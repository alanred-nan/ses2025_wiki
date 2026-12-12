// ============================================================================
// src/rbac.js —— 数据级权限：可见性过滤 + 归属校验
//
// 依据：docs/api-contract.md §4.1.1、Structure.md §7.2 / §7.3
//
// 为什么抽成公共工具（Structure.md §7.4）：
//   三张内容表（news_events / biographies / event_records）结构高度对称，
//   若各写一套权限逻辑，必然出现「某张表忘了加过滤」的漏挂 —— 这是本项目
//   最危险的失败模式（Implementation.md §5 风险表）。抽成两个函数，所有
//   读/写路由复用，漏挂的可能性从「每张表」降到「两个函数」。
//
// 两条独立的判定轴（Structure.md §4.3）：
//   1. 操作权（Role）—— 由 auth.js 的 requireAuth / requireAdmin 负责。
//   2. 归属权与可见性（Ownership & Visibility）—— 由本文件负责。
// ============================================================================

import { normalizeRole } from './auth.js'

// ---------------------------------------------------------------------------
// 内容表注册表
// ---------------------------------------------------------------------------

/**
 * 内容类型 → 物理表名 + 归属列。
 *
 * 全项目唯一一处「type 字符串 → 表名」的映射。**表名不来自用户输入**，
 * 只可能是这里的键 —— 这是防止 SQL 注入的关键：调用方传进来的 type
 * 若不在白名单里，直接拒绝，绝不拼进 SQL。
 */
export const CONTENT_TYPES = Object.freeze({
  news: { table: 'news_events', ownerColumn: 'author_id' },
  biographies: { table: 'biographies', ownerColumn: 'author_id' },
  events: { table: 'event_records', ownerColumn: 'author_id' },
})

/** type 是否为已注册的内容类型。 */
export function isContentType(type) {
  return typeof type === 'string' && Object.hasOwn(CONTENT_TYPES, type)
}

// ---------------------------------------------------------------------------
// 可见性
// ---------------------------------------------------------------------------

/**
 * 按当前身份生成 SQL 层的可见性过滤片段（契约 §1.2 / §4.1.1）。
 *
 * - 未登录            → visibility = 'public'
 * - 登录非 admin      → visibility IN ('public','internal')
 * - admin             → 不过滤（1=1）
 *
 * 返回 { sql, params }，供调用方拼进 WHERE。**必须在 SQL 层过滤**，
 * 绝不能「查全量再在前端隐藏」—— 那样数据已经在响应里发出去了。
 *
 * @param {{role?: string}|null|undefined} user 当前用户（来自 D1 回查）
 * @param {string} [column] 可见性列名；带表别名时传 'p.visibility'
 */
export function getVisibilityFilter(user, column = 'visibility') {
  if (!user) {
    return { sql: `${column} = 'public'`, params: [] }
  }
  const role = normalizeRole(user.role)
  if (role === 'admin') {
    return { sql: '1 = 1', params: [] }
  }
  // read-only 与 co-creator 同档：能看到 internal（契约 §1.2）
  return { sql: `${column} IN ('public','internal')`, params: [] }
}

/**
 * 判断某条内容对当前身份是否可见（与 getVisibilityFilter 保持同一套规则）。
 * 用于「已知 visibility 值」的单行判断，避免为一行数据再查一次库。
 */
export function isVisibleTo(visibility, user) {
  if (user && normalizeRole(user.role) === 'admin') return true
  if (visibility === 'public') return true
  if (visibility === 'internal') return Boolean(user)
  return false // admin_only 仅 admin，其余一律不可见
}

// ---------------------------------------------------------------------------
// 归属校验
// ---------------------------------------------------------------------------

/**
 * 归属校验（契约 §4.1.1）。
 *
 * 顺序很重要：**先查可见性 → 再判归属**。
 * 若先判归属，攻击者可以通过 403/404 的差异探测「这个 id 的内容是否存在」，
 * 把不可见内容的存在性泄露出去。所以看不到的一律 404。
 *
 * @param {object} c        Hono context（需已挂 requireAuth，且有 c.get('currentUser')）
 * @param {string} type     'news' | 'biographies' | 'events'
 * @param {number} id       内容 id
 * @returns {Promise<{ok: true, row: object} | {ok: false, status: number, code: string, message: string}>}
 */
export async function guardOwnership(c, type, id) {
  if (!isContentType(type)) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Not found' }
  }
  const { table, ownerColumn } = CONTENT_TYPES[type]

  const row = await c.env.DB.prepare(
    `SELECT id, ${ownerColumn} AS author_id, visibility FROM ${table} WHERE id = ?`,
  )
    .bind(id)
    .first()

  // 不存在 → 404
  if (!row) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Not found' }
  }

  const user = c.get('currentUser')
  if (!user) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' }
  }

  // 不可见 → 404（不是 403，避免泄露存在性）
  if (!isVisibleTo(row.visibility, user)) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Not found' }
  }

  // admin 放行任何内容
  if (normalizeRole(user.role) === 'admin') {
    return { ok: true, row }
  }

  // 非 admin：只能改自己的
  if (row.author_id !== user.id) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only edit your own content',
    }
  }

  return { ok: true, row }
}

/** 把 guardOwnership 的失败结果直接写成响应。 */
export function ownershipError(c, result) {
  return c.json({ error: { code: result.code, message: result.message } }, result.status)
}

// ---------------------------------------------------------------------------
// 定向隐藏（按用户）—— 契约 §4.8
// ---------------------------------------------------------------------------

/**
 * 追加「对我隐藏的内容不返回」的 SQL 片段。
 *
 * 这是 §4.8.3 的强制要求：**列表与单条详情都必须调用它**。
 * 只过滤列表、漏掉详情是最容易发生的漏洞 —— 被隐藏者直接
 * `GET /api/biographies/123` 就能读到全部内容。
 *
 * 与 getVisibilityFilter 的关系是**叠加**（AND），不是二选一：
 *   - visibility 管「角色档位」（public/internal/admin_only）
 *   - 本函数管「点了我的名」
 *
 * admin 不过滤（永远可见），未登录也无从「点名」（没有身份）。
 *
 * @param {{id:number, role:string}|null|undefined} user 来自 D1 回查
 * @param {string} type 内容类型（白名单值，由 CONTENT_TYPES 保证）
 * @param {string} [idColumn] 内容 id 列名；带表别名时传 'd.id'
 * @returns {{sql: string, params: any[]}} 追加到 WHERE 的片段（总是以 AND 开头或为 1=1）
 */
export function getHiddenFilter(user, type, idColumn = 'id') {
  // 未登录：没有身份，不存在「对谁隐藏」这回事
  if (!user) return { sql: '1=1', params: [] }
  // admin 永远可见（契约 §4.8.1）
  if (normalizeRole(user.role) === 'admin') return { sql: '1=1', params: [] }

  // type 是白名单值（调用方只能传 CONTENT_TYPES 的键），但仍做一次防御：
  // 不合法就不加过滤 —— 宁可放行也不拼一个可疑的字符串进 SQL。
  if (!isContentType(type)) return { sql: '1=1', params: [] }

  return {
    sql: `${idColumn} NOT IN (
            SELECT content_id FROM content_hidden_users
             WHERE type = ? AND user_id = ?)`,
    params: [type, user.id],
  }
}

/**
 * 读取某个类型下全部内容的隐藏名单（仅 admin 用，给管理界面展示）。
 *
 * 为什么**不**按 contentIds 做 `IN (?,?,...)`：一页最多 100 条，加上 type 参数
 * 很容易超出 SQLite 的变量上限（"too many SQL variables"），整个列表接口会 500。
 * 这里改为一次取整个 type 的隐藏记录（该表本来就很小 —— 只有 admin 主动点过
 * 名才会有行），然后在内存里分组。
 *
 * @param {object} env
 * @param {string} type
 * @returns {Promise<Map<number, number[]>>} content_id → 被隐藏的 user_id 列表
 */
export async function loadHiddenUsers(env, type) {
  if (!isContentType(type)) return new Map()

  const { results } = await env.DB.prepare(
    'SELECT content_id, user_id FROM content_hidden_users WHERE type = ?',
  )
    .bind(type)
    .all()

  return results.reduce((map, row) => {
    const list = map.get(row.content_id) ?? []
    list.push(row.user_id)
    map.set(row.content_id, list)
    return map
  }, new Map())
}
