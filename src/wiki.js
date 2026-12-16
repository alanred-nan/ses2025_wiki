// ============================================================================
// src/wiki.js —— 两个 Wiki 栏目：biographies（纪传）/ event_records（编年）
//
// 契约：docs/api-contract.md §4.3
//
// 两张表结构**完全对称**（title/content/author_id/visibility/created_at/
// updated_at），因此用一个工厂按内容类型生成两组路由。权限逻辑只写一遍，
// 杜绝「纪传加了过滤、编年忘了加」这类漏挂 —— Implementation.md §5 风险表
// 里最危险的失败模式。
//
// 硬约定（改之前先改契约）：
//   1. 读：列表与**单条详情都要**按可见性收窄。只过滤列表不过滤详情 =
//      攻击者直接 GET /api/biographies/123 就能读到 admin_only 内容。
//   2. 写：POST 需 co-creator+（服务端写 author_id）；PUT 必须走
//      guardOwnership（admin 放行，其余只能改自己的），找不到/不可见一律 404。
//   3. PUT 整篇覆盖，不做字段级 patch；updated_at 由 UPDATE 语句手写
//      （W1 决策：不用触发器）。
//   4. 内容存的是**原始 Markdown**，后端不做 HTML 过滤；净化在前端渲染管线
//      （marked → DOMPurify）完成。
// ============================================================================

import { Hono } from 'hono'
import {
  authorFieldsOf,
  hasRoleAtLeast,
  loadCurrentUser,
  normalizeRole,
  requireAuth,
} from './auth.js'
import { CONTENT_TYPES, getVisibilityFilter, getHiddenFilter, guardOwnership, ownershipError, loadHiddenUsers } from './rbac.js'
import { snapshotBeforeWrite } from './revisions.js'

export const wikiRoutes = new Hono()

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const TITLE_MIN = 1
const TITLE_MAX = 200
const CONTENT_MAX = 100_000
const VISIBILITIES = Object.freeze(['public', 'internal', 'admin_only'])

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

/** 列表里不带全文，避免一页拉回上百篇 Markdown。 */
const LIST_COLUMNS = 'd.id, d.title, d.author_id, u.username AS author_username, u.nickname AS author_nickname, d.visibility, d.created_at, d.updated_at'

// ---------------------------------------------------------------------------
// 响应辅助
// ---------------------------------------------------------------------------

const fail = (c, status, code, message) => c.json({ error: { code, message } }, status)
const validationError = (c, message) => fail(c, 400, 'VALIDATION_ERROR', message)

async function readJsonBody(c) {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

/** @returns {{limit:number, offset:number} | {error:string}} */
function readPaging(c) {
  const rawLimit = c.req.query('limit')
  const rawOffset = c.req.query('offset')
  let limit = DEFAULT_LIMIT
  let offset = 0
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) return { error: 'limit must be a non-negative integer' }
    limit = Math.min(MAX_LIMIT, Math.max(1, Number(rawLimit)))
  }
  if (rawOffset !== undefined) {
    if (!/^\d+$/.test(rawOffset)) return { error: 'offset must be a non-negative integer' }
    offset = Number(rawOffset)
  }
  return { limit, offset }
}

/** 严格解析路径 id：必须是正整数，否则 404（不把非法 id 暴露成参数错误）。 */
function readId(c) {
  const raw = c.req.param('id')
  if (!/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * 校验 title / content（POST 与 PUT 共用）。
 * @returns {{title:string, content:string, visibility:string} | {error:string}}
 */
function readDoc(body, { requireVisibility = false } = {}) {
  if (typeof body.title !== 'string') return { error: 'title must be a string' }
  const title = body.title.trim()
  if (title.length < TITLE_MIN) return { error: 'title must not be empty' }
  if (title.length > TITLE_MAX) return { error: `title must be at most ${TITLE_MAX} characters` }

  if (typeof body.content !== 'string') return { error: 'content must be a string' }
  // 允许空正文（先建标题后补内容），但必须给字符串
  if (body.content.length > CONTENT_MAX) {
    return { error: `content must be at most ${CONTENT_MAX} characters` }
  }

  let visibility
  if (body.visibility !== undefined && body.visibility !== null) {
    if (!VISIBILITIES.includes(body.visibility)) {
      return { error: `visibility must be one of ${VISIBILITIES.join(', ')}` }
    }
    visibility = body.visibility
  } else if (requireVisibility) {
    // PUT 不传 visibility 时不改原可见性 —— 由调用方决定如何处理（undefined）
    visibility = undefined
  } else {
    visibility = 'public'
  }

  return { title, content: body.content, visibility }
}

// ---------------------------------------------------------------------------
// 路由工厂：为一种内容类型生成 4 条路由
// ---------------------------------------------------------------------------

/**
 * @param {{type:string, listKey:string, itemKey:string, path:string, table:string, label:string}} spec
 */
function makeWikiRouter(spec) {
  const { type, listKey, itemKey, path, table } = spec

  // ---- GET 列表（匿名可读，按可见性收窄） ----
  wikiRoutes.get(`/${path}`, async (c) => {
    // 身份来自 D1 回查（被降权的 admin 立刻只看到 public+internal）
    const user = c.get('currentUser') ?? (await loadCurrentUser(c))

    const paging = readPaging(c)
    if (paging.error) return validationError(c, paging.error)
    const { limit, offset } = paging

    const vis = getVisibilityFilter(user, 'd.visibility')
    // 定向隐藏（契约 §4.8）：与 visibility 叠加，不是替代。
    const hid = getHiddenFilter(user, type, 'd.id')
    const whereSql = `${vis.sql} AND ${hid.sql}`
    const whereParams = [...vis.params, ...hid.params]

    const totalRow = await c.env.DB.prepare(
      `SELECT count(*) AS n FROM ${table} d WHERE ${whereSql}`,
    )
      .bind(...whereParams)
      .first()

    const { results } = await c.env.DB.prepare(
      `SELECT ${LIST_COLUMNS}
         FROM ${table} d
         JOIN users u ON u.id = d.author_id
        WHERE ${whereSql}
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT ? OFFSET ?`,
    )
      .bind(...whereParams, limit, offset)
      .all()

    // admin 额外拿到隐藏名单，管理页才能展示与编辑（契约 §4.8）
    let hiddenMap = new Map()
    if (normalizeRole(user?.role) === 'admin' && results.length > 0) {
      hiddenMap = await loadHiddenUsers(c.env, type)
    }

    return c.json({
      [listKey]: results.map((row) =>
        normalizeRole(user?.role) === 'admin'
          ? { ...row, hidden_for_user_ids: hiddenMap.get(row.id) ?? [] }
          : { ...row },
      ),
      total: Number(totalRow?.n ?? 0),
    })
  })

  // ---- GET 单条（防「列表过滤了、详情漏了」的绕过） ----
  wikiRoutes.get(`/${path}/:id`, async (c) => {
    const id = readId(c)
    if (id === null) return fail(c, 404, 'NOT_FOUND', 'Not found')

    const user = c.get('currentUser') ?? (await loadCurrentUser(c))
    const vis = getVisibilityFilter(user, 'd.visibility')
    // 定向隐藏也必须进**详情**查询（契约 §4.8.3）：只过滤列表、漏掉详情，
    // 被隐藏者直接 GET /api/biographies/123 就能读到全部内容。
    const hid = getHiddenFilter(user, type, 'd.id')

    // 可见性与 id 条件写在同一条 SQL 里：不可见与不存在返回完全相同的 404，
    // 不泄露「这条内容存在但你看不到」。
    const row = await c.env.DB.prepare(
      `SELECT d.id, d.title, d.content, d.author_id, u.username AS author_username, u.nickname AS author_nickname,
              d.visibility, d.created_at, d.updated_at
         FROM ${table} d
         JOIN users u ON u.id = d.author_id
        WHERE d.id = ? AND ${vis.sql} AND ${hid.sql}`,
    )
      .bind(id, ...vis.params, ...hid.params)
      .first()

    if (!row) return fail(c, 404, 'NOT_FOUND', 'Not found')
    const { author_username, author_nickname, ...rest } = row
    return c.json({
      [itemKey]: {
        ...rest,
        ...authorFieldsOf({ author_id: row.author_id, author_username, author_nickname }, user),
      },
    })
  })

  // ---- POST 新建（co-creator+，服务端写 author_id） ----
  wikiRoutes.post(`/${path}`, requireAuth, async (c) => {
    const user = c.get('currentUser')
    if (!hasRoleAtLeast(user, 'co-creator')) {
      return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
    }

    const body = await readJsonBody(c)
    if (!body) return validationError(c, 'Request body must be a JSON object')

    const parsed = readDoc(body)
    if (parsed.error) return validationError(c, parsed.error)

    // author_id 只取服务端回查到的 id，请求体里的一律忽略
    const row = await c.env.DB.prepare(
      `INSERT INTO ${table} (title, content, author_id, visibility)
       VALUES (?, ?, ?, ?)
       RETURNING id, title, content, author_id, visibility, created_at, updated_at`,
    )
      .bind(parsed.title, parsed.content, user.id, parsed.visibility)
      .first()

    // 本人刚建自己的内容：viewer 传自己，展示名回退为本人用户名
    const { author_username, author_nickname, ...rest } = row
    return c.json(
      {
        [itemKey]: {
          ...rest,
          ...authorFieldsOf(
            { author_id: row.author_id, author_username: user.username, author_nickname: user.nickname },
            user,
          ),
        },
      },
      201,
    )
  })

  // ---- PUT 整篇覆盖（归属校验：本人或 admin） ----
  wikiRoutes.put(`/${path}/:id`, requireAuth, async (c) => {
    const user = c.get('currentUser')
    if (!hasRoleAtLeast(user, 'co-creator')) {
      return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
    }

    const id = readId(c)
    if (id === null) return fail(c, 404, 'NOT_FOUND', 'Not found')

    // 先查可见性再判归属（顺序见 rbac.js 注释）：看不到的一律 404
    const guard = await guardOwnership(c, type, id)
    if (!guard.ok) return ownershipError(c, guard)

    const body = await readJsonBody(c)
    if (!body) return validationError(c, 'Request body must be a JSON object')

    const parsed = readDoc(body, { requireVisibility: true })
    if (parsed.error) return validationError(c, parsed.error)

    // 可见性：请求体给了就用（仅 admin 能改成 admin_only，见下），
    // 没给就保持原值 —— 避免普通编辑者把文章意外「降级/升级」可见性。
    let visibility = guard.row.visibility
    if (parsed.visibility !== undefined) {
      // 非 admin 不得把内容设为 admin_only（那等于自己写完后藏起来，
      // 也等于越权改变内容的可读范围）。契约 §4.3 未显式规定，此处按最小权限收口。
      if (parsed.visibility === 'admin_only' && user.role !== 'admin') {
        return fail(c, 403, 'FORBIDDEN', 'Only admin can set admin_only visibility')
      }
      visibility = parsed.visibility
    }

    // 快照（W8）：在 UPDATE 之前存一份**旧内容**，补上「后写覆盖丢内容」。
    // 注意要回查完整行：guard.row 只含 id / author_id / visibility，没有 content。
    // 快照失败不会阻断保存（内部吞掉异常）。
    await snapshotBeforeWrite(c.env, type, id, user.id)

    // updated_at 手工写入（W1 决策：不用触发器）
    await c.env.DB.prepare(
      `UPDATE ${table}
          SET title = ?, content = ?, visibility = ?, updated_at = datetime('now')
        WHERE id = ?`,
    )
      .bind(parsed.title, parsed.content, visibility, id)
      .run()

    const row = await c.env.DB.prepare(
      `SELECT d.id, d.title, d.content, d.author_id, u.username AS author_username, u.nickname AS author_nickname,
              d.visibility, d.created_at, d.updated_at
         FROM ${table} d JOIN users u ON u.id = d.author_id
        WHERE d.id = ?`,
    )
      .bind(id)
      .first()

    const { author_username, author_nickname, ...rest } = row
    return c.json({
      [itemKey]: {
        ...rest,
        ...authorFieldsOf({ author_id: row.author_id, author_username, author_nickname }, user),
      },
    })
  })

  // ---- DELETE 删除（归属校验：本人或 admin，契约 §4.4） ----
  // 返回值：204 无正文。不可见 → 404（不泄露存在性）；他人内容 → 403。
  wikiRoutes.delete(`/${path}/:id`, requireAuth, async (c) => {
    const user = c.get('currentUser')
    // 至少 co-creator：read-only 本身就没有过写权限，不能靠删除「清掉」别人的内容
    if (!hasRoleAtLeast(user, 'co-creator')) {
      return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
    }

    const id = readId(c)
    if (id === null) return fail(c, 404, 'NOT_FOUND', 'Not found')

    // 可见性 + 归属一次校完：不可见→404、他人内容→403、admin→放行
    const guard = await guardOwnership(c, type, id)
    if (!guard.ok) return ownershipError(c, guard)

    // 快照（W8）：Wiki 栏目是硬删除，删后无法恢复。存一份再删，
    // 让误删可救（与 news 删除同一口径）。
    await snapshotBeforeWrite(c.env, type, id, user.id)

    await c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run()

    return c.body(null, 204)
  })
}

// ---------------------------------------------------------------------------
// 注册两张表（路径沿用契约 §4.3 的命名）
// ---------------------------------------------------------------------------

makeWikiRouter({
  type: 'biographies',
  listKey: 'biographies',
  itemKey: 'biography',
  path: 'biographies',
  table: CONTENT_TYPES.biographies.table,
  label: '纪传',
})

makeWikiRouter({
  type: 'events',
  listKey: 'events',
  itemKey: 'event',
  path: 'events',
  table: CONTENT_TYPES.events.table,
  label: '编年',
})
