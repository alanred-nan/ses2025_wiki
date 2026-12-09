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
