// ============================================================================
// src/feedback.js —— 反馈：共创者 → 管理员留言通道（W7）
//
// 契约：docs/api-contract.md §4.6
//
// 硬约定（改之前先改契约）：
//   1. 提交需 **co-creator 及以上**；read-only → 403，未登录 → 401。
//   2. **读取与标记仅 admin**。提交者本人在列表接口上也看不到自己的反馈
//      （契约 §4.6.4：反馈里常含「谁在捣乱」，让被反馈者可见会劝退提交者）。
//      —— 这不是权限写窄了，是有意的设计。
//   3. **不做删除**，只做 open ⇄ done 状态流转，历史全量保留。
//   4. user_id 只取服务端回查身份，请求体同名字段一律忽略。
//   5. 对外只暴露 status（open/done），不暴露裸的 is_resolved；
//      两者是映射关系，前端若依赖 is_resolved 会在改存储时被迫跟着改。
// ============================================================================

import { Hono } from 'hono'
import {
  authorFieldsOf,
  hasRoleAtLeast,
  loadCurrentUser,
  requireAdmin,
  requireAuth,
  unauthorizedResponse,
} from './auth.js'

export const feedbackRoutes = new Hono()

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** content 上限（契约 §4.6.3）。DB 层有同值 CHECK 兜底。 */
const CONTENT_MAX = 1000

/** 对外状态枚举 ↔ 存储列 is_resolved 的双向映射。 */
const STATUS_TO_RESOLVED = Object.freeze({ open: 0, done: 1 })
const RESOLVED_TO_STATUS = Object.freeze({ 0: 'open', 1: 'done' })

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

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

// ---------------------------------------------------------------------------
// 行 → JSON
// ---------------------------------------------------------------------------

/**
 * feedbacks 行 → 对外形状（契约 §4.6.2）。
 * 只出 status，不出 is_resolved —— 存储细节不外泄。
 */
const toFeedback = (row, viewer) => ({
  id: row.id,
  user_id: row.user_id,
  ...authorFieldsOf({ author_id: row.user_id, author_username: row.author_username, author_nickname: row.author_nickname }, viewer),
  content: row.content,
  status: RESOLVED_TO_STATUS[Number(row.is_resolved)] ?? 'open',
  created_at: row.created_at,
  resolved_at: row.resolved_at ?? null,
})

/** 统一的 SELECT 列清单，避免两处查询口径漂移。 */
const FEEDBACK_COLUMNS = `f.id, f.user_id, u.username AS author_username, u.nickname AS author_nickname, f.content,
         f.is_resolved, f.created_at, f.resolved_at`

// ---------------------------------------------------------------------------
// 分页（契约 §5，与 news.js 同口径）
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 权限辅助
// ---------------------------------------------------------------------------

/**
 * 要求「co-creator 及以上」，身份以 D1 回查为准。
 *
 * 为什么不直接读 JWT 的 role：JWT 里的 role 是签发时快照，降权后旧 token
 * 仍带旧角色（auth.js 已知局限）。反馈是写操作，必须实时回查。
 *
 * 注意 requireAuth 是 Hono 中间件（内部 `await next()`），不能当普通函数用；
 * 所以这里返回 `{ response }` 或 `{ user }`，由调用方决定直接返回哪个。
 *
 * @returns {Promise<{user: object}|{response: Response}>}
 */
async function requireCoCreator(c) {
  const user = await loadCurrentUser(c)
  if (!user) return { response: unauthorizedResponse(c) }
  if (!hasRoleAtLeast(user, 'co-creator')) {
    return {
      response: fail(c, 403, 'FORBIDDEN', 'Requires co-creator or above'),
    }
  }
  return { user }
}

// ---------------------------------------------------------------------------
// POST /api/feedback —— 提交反馈（co-creator+）
// ---------------------------------------------------------------------------

feedbackRoutes.post('/feedback', requireAuth, async (c) => {
  const auth = await requireCoCreator(c)
  if (!auth.user) return auth.response
  const user = auth.user

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  if (typeof body.content !== 'string') {
    return validationError(c, 'content must be a string')
  }
  const content = body.content.trim()
  if (content.length === 0) return validationError(c, 'content must not be empty')
  if (content.length > CONTENT_MAX) {
    return validationError(c, `content must be at most ${CONTENT_MAX} characters`)
  }

  // user_id 取服务端身份，请求体里的 user_id 视而不见（契约 §4.6.1 #5）。
  // 用 RETURNING 拿 id，再 join 一次拿作者字段 —— 保证响应形状与列表完全一致。
  const inserted = await c.env.DB.prepare(
    `INSERT INTO feedbacks (user_id, content) VALUES (?, ?) RETURNING id`,
  )
    .bind(user.id, content)
    .first()

  const created = await c.env.DB.prepare(
    `SELECT ${FEEDBACK_COLUMNS} FROM feedbacks f JOIN users u ON u.id = f.user_id WHERE f.id = ?`,
  )
    .bind(inserted.id)
    .first()

  return c.json({ feedback: toFeedback(created, user) }, 201)
})

// ---------------------------------------------------------------------------
// GET /api/feedback?status=&limit=&offset= —— 列表（仅 admin）
// ---------------------------------------------------------------------------

feedbackRoutes.get('/feedback', requireAdmin, async (c) => {
  const paging = readPaging(c)
  if (paging.error) return validationError(c, paging.error)
  const { limit, offset } = paging

  // status 非法值是 400，而不是「当作不过滤」—— 静默忽略会让管理员
  // 以为筛过了、实际看到全量，进而漏掉未处理项。
  const rawStatus = c.req.query('status')
  let resolvedFilter = null
  if (rawStatus !== undefined && rawStatus !== '') {
    if (!Object.hasOwn(STATUS_TO_RESOLVED, rawStatus)) {
      return validationError(c, 'status must be one of: open, done')
    }
    resolvedFilter = STATUS_TO_RESOLVED[rawStatus]
  }

  const where = resolvedFilter === null ? '' : 'WHERE f.is_resolved = ?'
  const whereBinds = resolvedFilter === null ? [] : [resolvedFilter]

  const totalRow = await c.env.DB.prepare(
    `SELECT count(*) AS n FROM feedbacks f ${where}`,
  )
    .bind(...whereBinds)
    .first()

  const { results } = await c.env.DB.prepare(
    `SELECT ${FEEDBACK_COLUMNS}
       FROM feedbacks f
       JOIN users u ON u.id = f.user_id
       ${where}
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(...whereBinds, limit, offset)
    .all()

  return c.json({
    feedbacks: results.map((row) => toFeedback(row, c.get('currentUser'))),
    total: Number(totalRow?.n ?? 0),
  })
})

// ---------------------------------------------------------------------------
// PATCH /api/feedback/:id —— 标记已处理 / 恢复未处理（仅 admin）
// ---------------------------------------------------------------------------

feedbackRoutes.patch('/feedback/:id', requireAdmin, async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) {
    return fail(c, 404, 'NOT_FOUND', 'Feedback not found')
  }

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  if (typeof body.status !== 'string' || !Object.hasOwn(STATUS_TO_RESOLVED, body.status)) {
    return validationError(c, 'status must be one of: open, done')
  }
  const nextStatus = body.status

  // resolved_at 的语义：保留**首次**处理时间。
  //   - 转 done 且原本为 open → 写当前时间
  //   - 转 done 且已经是 done → 保留原值（幂等，不刷新时间戳）
  //   - 转 open → 清空（未处理的不该有处理时间）
  // 用 CASE 在同一条语句里判定，避免「先查再写」的竞态。
  const result = await c.env.DB.prepare(
    `UPDATE feedbacks
        SET is_resolved = ?1,
            resolved_at = CASE
              WHEN ?1 = 0 THEN NULL
              WHEN is_resolved = 1 THEN coalesce(resolved_at, datetime('now'))
              ELSE datetime('now')
            END
      WHERE id = ?2`,
  )
    .bind(STATUS_TO_RESOLVED[nextStatus], id)
    .run()

  if (!result?.meta?.changes) {
    // 目标不存在；或值本就相同 —— SQLite 对「UPDATE 成相同值」仍计 changes = 1，
    // 所以走到这里只可能是 id 不存在。
    return fail(c, 404, 'NOT_FOUND', 'Feedback not found')
  }

  const updated = await c.env.DB.prepare(
    `SELECT ${FEEDBACK_COLUMNS} FROM feedbacks f JOIN users u ON u.id = f.user_id WHERE f.id = ?`,
  )
    .bind(id)
    .first()

  return c.json({ feedback: toFeedback(updated, c.get('currentUser')) })
})
