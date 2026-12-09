// ============================================================================
// src/posts.js —— 讨论区：帖子 + 回复 + 每日限额 + admin 部分隐藏
//
// 契约：docs/api-contract.md §4.5
//
// 硬约定（改之前先改契约）：
//   1. 每用户每日最多 3 条**帖子**（回复不计入）；「日」按 Asia/Shanghai (UTC+8) 划分。
//   2. 任意登录用户可发帖/回复；**所有人**（含未登录）可读。
//   3. admin 可把单条帖子 / 单条回复 is_hidden = 1；隐藏后普通用户整条看不到，
//      admin 仍可见并带 is_hidden: true。主帖被隐藏时其回复一并不可见。
//   4. 限额必须**原子**判断：INSERT ... SELECT ... WHERE (count) < 3，
//      不允许「先 SELECT count 再 INSERT」（并发下会漏成 4 条）。
// ============================================================================

import { Hono } from 'hono'

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 每人每日发帖上限（契约 §4.5.1 规则 1）。 */
export const POST_DAILY_LIMIT = 3

const POST_CONTENT_MAX = 2000
const REPLY_CONTENT_MAX = 500

/**
 * UTC+8 偏移量的 SQL 表达式片段。
 * 用固定 '+8 hours' 而不是 localtime —— localtime 依赖服务器时区，D1 下不可控。
 */
const CST_OFFSET = "'+8 hours'"

// ---------------------------------------------------------------------------
// 响应辅助
// ---------------------------------------------------------------------------

const fail = (c, status, code, message) => c.json({ error: { code, message } }, status)
const validationError = (c, message) => fail(c, 400, 'VALIDATION_ERROR', message)

const isAdmin = (user) => user?.role === 'admin'

/** 读取并校验 content。返回 { value } 或 { error }。 */
function readContent(body, max) {
  if (typeof body?.content !== 'string') return { error: 'content must be a string' }
  const value = body.content.trim()
  if (value.length === 0) return { error: 'content must not be empty' }
  if (value.length > max) return { error: `content must be at most ${max} characters` }
  return { value }
}

async function readJsonBody(c) {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// quota 计算（契约 §4.5.3）
// ---------------------------------------------------------------------------

/**
 * 今日（UTC+8）用量与重置时刻。
 * reset_at = 北京时间次日 00:00 对应的 UTC ISO 字符串。
 *
 * SQL：date('now','+8 hours') 是北京「今天」；再 datetime(那天, '-8 hours', '+1 day')
 * 得到北京次日 0 点对应的 UTC 时刻。
 */
async function getQuota(env, userId) {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM posts
         WHERE user_id = ?1
           AND date(created_at, ${CST_OFFSET}) = date('now', ${CST_OFFSET})) AS used,
       datetime(date('now', ${CST_OFFSET}) || ' 00:00:00', '-8 hours', '+1 day') AS reset_at`,
  )
    .bind(userId)
    .first()

  const used = Number(row?.used ?? 0)
  return {
    limit: POST_DAILY_LIMIT,
    used,
    remaining: Math.max(0, POST_DAILY_LIMIT - used),
    // D1 返回 'YYYY-MM-DD HH:MM:SS'（UTC），转 ISO 8601 以符合契约 §1 时间格式
    reset_at: row?.reset_at ? `${row.reset_at.replace(' ', 'T')}Z` : null,
  }
}

// ---------------------------------------------------------------------------
// 行 → JSON
// ---------------------------------------------------------------------------

const toReply = (row) => ({
  id: row.id,
  post_id: row.post_id,
  user_id: row.user_id,
  author_email: row.author_email,
  content: row.content,
  is_hidden: row.is_hidden === 1,
  created_at: row.created_at,
})

const toPost = (row, replies) => ({
  id: row.id,
  user_id: row.user_id,
  author_email: row.author_email,
  content: row.content,
  is_hidden: row.is_hidden === 1,
  created_at: row.created_at,
  reply_count: replies.length,
  replies,
})

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

export const postsRoutes = new Hono()

// GET /api/posts?limit=&offset=  —— 列表（匿名可读）
postsRoutes.get('/posts', async (c) => {
  const user = c.get('user')
  const admin = isAdmin(user)

  // 分页（契约 §5）：limit 默认 20、上限 100；非法 → 400
  const rawLimit = c.req.query('limit')
  const rawOffset = c.req.query('offset')
  let limit = 20
  let offset = 0
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) return validationError(c, 'limit must be a non-negative integer')
    limit = Math.min(100, Math.max(1, Number(rawLimit)))
  }
  if (rawOffset !== undefined) {
    if (!/^\d+$/.test(rawOffset)) return validationError(c, 'offset must be a non-negative integer')
    offset = Number(rawOffset)
  }

  // admin 能看到已隐藏的；其他人只看到未隐藏的
  const hiddenClause = admin ? '' : 'WHERE p.is_hidden = 0'
  const total = await c.env.DB.prepare(
    `SELECT count(*) AS n FROM posts p ${admin ? '' : 'WHERE p.is_hidden = 0'}`,
  ).first()

  const { results: postRows } = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.email AS author_email, p.content, p.is_hidden, p.created_at
       FROM posts p
       JOIN users u ON u.id = p.user_id
       ${hiddenClause}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(limit, offset)
    .all()

  const ids = postRows.map((r) => r.id)
  let repliesByPost = new Map()

  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',')
    // 主帖可见性已在上面的查询里处理；这里只管回复自身的 is_hidden
    const replyFilter = admin ? '' : 'AND r.is_hidden = 0'
    const { results: replyRows } = await c.env.DB.prepare(
      `SELECT r.id, r.post_id, r.user_id, u.email AS author_email, r.content, r.is_hidden, r.created_at
         FROM post_replies r
         JOIN users u ON u.id = r.user_id
        WHERE r.post_id IN (${placeholders}) ${replyFilter}
        ORDER BY r.created_at ASC, r.id ASC`,
    )
      .bind(...ids)
      .all()

    repliesByPost = replyRows.reduce((map, row) => {
      const list = map.get(row.post_id) ?? []
      list.push(toReply(row))
      map.set(row.post_id, list)
      return map
    }, new Map())
  }

  return c.json({
    posts: postRows.map((row) => toPost(row, repliesByPost.get(row.id) ?? [])),
    total: Number(total?.n ?? 0),
    quota: user ? await getQuota(c.env, user.sub) : null,
  })
})

// POST /api/posts —— 发帖（任意登录用户，每日限 3 条）
postsRoutes.post('/posts', async (c) => {
  const user = c.get('user')
  if (!user) return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized')

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readContent(body, POST_CONTENT_MAX)
  if (parsed.error) return validationError(c, parsed.error)

  // 原子限额：插入与计数在同一条语句里，杜绝「先查后写」的并发竞态。
  // changes === 0 代表 WHERE 不成立 —— 即今日已满额。
  const result = await c.env.DB.prepare(
    `INSERT INTO posts (user_id, content)
     SELECT ?1, ?2
      WHERE (SELECT count(*) FROM posts
              WHERE user_id = ?1
                AND date(created_at, ${CST_OFFSET}) = date('now', ${CST_OFFSET})) < ?3`,
  )
    .bind(user.sub, parsed.value, POST_DAILY_LIMIT)
    .run()

  const quota = await getQuota(c.env, user.sub)

  if (!result?.meta?.changes) {
    // 429 是唯一带附加数据的错误：前端要拿 quota 显示「明天再来」
    return c.json(
      { error: { code: 'TOO_MANY_REQUESTS', message: 'Daily post limit reached' }, quota },
      429,
    )
  }

  const row = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.email AS author_email, p.content, p.is_hidden, p.created_at
       FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
  )
    .bind(result.meta.last_row_id)
    .first()

  return c.json({ post: toPost(row, []), quota }, 201)
})

// POST /api/posts/:id/replies —— 回复（不计入每日限额）
postsRoutes.post('/posts/:id/replies', async (c) => {
  const user = c.get('user')
  if (!user) return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized')

  const postId = Number(c.req.param('id'))
  if (!Number.isInteger(postId) || postId <= 0) return validationError(c, 'Invalid post id')

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readContent(body, REPLY_CONTENT_MAX)
  if (parsed.error) return validationError(c, parsed.error)

  // 帖子不存在，或对当前身份不可见（已被隐藏且非 admin）→ 404。
  // 隐藏帖子下不能回复，避免「回复飘在看不见的主帖下」。
  const post = await c.env.DB.prepare('SELECT id, is_hidden FROM posts WHERE id = ?')
    .bind(postId)
    .first()
  if (!post) return fail(c, 404, 'NOT_FOUND', 'Post not found')
  if (post.is_hidden === 1 && !isAdmin(user)) {
    return fail(c, 404, 'NOT_FOUND', 'Post not found')
  }

  const result = await c.env.DB.prepare(
    'INSERT INTO post_replies (post_id, user_id, content) VALUES (?, ?, ?)',
  )
    .bind(postId, user.sub, parsed.value)
    .run()

  const row = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.email AS author_email, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.id = ?`,
  )
    .bind(result.meta.last_row_id)
    .first()

  return c.json({ reply: toReply(row) }, 201)
})

// ---------------------------------------------------------------------------
// PATCH .../hidden —— 部分隐藏（仅 admin）
// ---------------------------------------------------------------------------

/** 仅 admin 可过的守卫。 */
async function requireAdmin(c, next) {
  const user = c.get('user')
  if (!user) return fail(c, 401, 'UNAUTHORIZED', 'Unauthorized')
  if (!isAdmin(user)) return fail(c, 403, 'FORBIDDEN', 'Admin access required')
  await next()
}

async function readIsHidden(c) {
  const body = await readJsonBody(c)
  if (!body) return { error: 'Request body must be a JSON object' }
  if (typeof body.is_hidden !== 'boolean') return { error: 'is_hidden must be a boolean' }
  return { value: body.is_hidden }
}

postsRoutes.patch('/posts/:id/hidden', requireAdmin, async (c) => {
  const postId = Number(c.req.param('id'))
  if (!Number.isInteger(postId) || postId <= 0) return validationError(c, 'Invalid post id')

  const parsed = await readIsHidden(c)
  if (parsed.error) return validationError(c, parsed.error)

  const result = await c.env.DB.prepare('UPDATE posts SET is_hidden = ? WHERE id = ?')
    .bind(parsed.value ? 1 : 0, postId)
    .run()
  if (!result?.meta?.changes) return fail(c, 404, 'NOT_FOUND', 'Post not found')

  const row = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.email AS author_email, p.content, p.is_hidden, p.created_at
       FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
  )
    .bind(postId)
    .first()

  const { results: replyRows } = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.email AS author_email, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.post_id = ?
      ORDER BY r.created_at ASC, r.id ASC`,
  )
    .bind(postId)
    .all()

  return c.json({ post: toPost(row, replyRows.map(toReply)) })
})

postsRoutes.patch('/replies/:id/hidden', requireAdmin, async (c) => {
  const replyId = Number(c.req.param('id'))
  if (!Number.isInteger(replyId) || replyId <= 0) return validationError(c, 'Invalid reply id')

  const parsed = await readIsHidden(c)
  if (parsed.error) return validationError(c, parsed.error)

  const result = await c.env.DB.prepare('UPDATE post_replies SET is_hidden = ? WHERE id = ?')
    .bind(parsed.value ? 1 : 0, replyId)
    .run()
  if (!result?.meta?.changes) return fail(c, 404, 'NOT_FOUND', 'Reply not found')

  const row = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.email AS author_email, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.id = ?`,
  )
    .bind(replyId)
    .first()

  return c.json({ reply: toReply(row) })
})
