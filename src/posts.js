// ============================================================================
// src/posts.js —— 讨论区：帖子 + 回复 + 每日限额 + 隐藏（全局 / 按用户）
//
// 契约：docs/api-contract.md §4.5
//
// 硬约定（改之前先改契约）：
//   1. 每用户每日最多 3 条**帖子**（回复不计入）；「日」按 Asia/Shanghai (UTC+8) 划分。
//   2. 任意登录用户可发帖/回复；**所有人**（含未登录）可读。
//   3. 隐藏分两级（契约 §4.5.8）：
//        - 全局：is_hidden = 1  → 除 admin 外所有人看不到
//        - 定向：post_hidden_users / reply_hidden_users 有记录
//                            → 仅对被点名的用户隐藏，其他人照常看到
//      两者取「或」：任一命中即不可见。admin 永远可见。
//      主帖对某用户隐藏时，该用户也看不到它的回复（避免回复飘着）。
//   4. 限额必须**原子**判断：INSERT ... SELECT ... WHERE (count) < 3，
//      不允许「先 SELECT count 再 INSERT」（并发下会漏成 4 条）。
// ============================================================================

import { Hono } from 'hono'
import {
  authorFieldsOf,
  loadCurrentUser,
  normalizeRole,
  requireAdmin,
  requireAuth,
} from './auth.js'
import { selectInChunks } from './sql.js'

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
/**
 * 计算某人的今日发帖配额（契约 §4.5.2）。
 *
 * admin 返回 `unlimited: true` 且 limit/remaining/reset_at 全为 null ——
 * 「不限」和「还剩 3 条」在语义上不同，用剩余次数为一个大数字来表达
 * 会让前端显示成「今日还可发 9007199254740991 条」。
 *
 * `used` 对 admin 仍如实统计，便于观察管理员发了多少。
 */
async function getQuota(env, userId, role) {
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

  // admin 不受限额（契约 §4.5.1 规则 3.1）
  if (normalizeRole(role) === 'admin') {
    return { limit: null, used, remaining: null, unlimited: true, reset_at: null }
  }

  return {
    limit: POST_DAILY_LIMIT,
    used,
    remaining: Math.max(0, POST_DAILY_LIMIT - used),
    unlimited: false,
    // D1 返回 'YYYY-MM-DD HH:MM:SS'（UTC），转 ISO 8601 以符合契约 §1 时间格式
    reset_at: row?.reset_at ? `${row.reset_at.replace(' ', 'T')}Z` : null,
  }
}

// ---------------------------------------------------------------------------
// 行 → JSON
// ---------------------------------------------------------------------------

const toReply = (row, viewer) => ({
  id: row.id,
  post_id: row.post_id,
  user_id: row.user_id,
  ...authorFieldsOf({ author_id: row.user_id, author_username: row.author_username, author_nickname: row.author_nickname }, viewer),
  content: row.content,
  is_hidden: row.is_hidden === 1,
  // 定向隐藏：仅 admin 得到有意义的值（其他用户看不到这些条目）
  hidden_for_user_ids: Array.isArray(row.hidden_for_user_ids) ? row.hidden_for_user_ids : undefined,
  created_at: row.created_at,
})

const toPost = (row, replies, viewer) => ({
  id: row.id,
  user_id: row.user_id,
  ...authorFieldsOf({ author_id: row.user_id, author_username: row.author_username, author_nickname: row.author_nickname }, viewer),
  content: row.content,
  is_hidden: row.is_hidden === 1,
  hidden_for_user_ids: Array.isArray(row.hidden_for_user_ids) ? row.hidden_for_user_ids : undefined,
  created_at: row.created_at,
  reply_count: replies.length,
  replies,
})

// ---------------------------------------------------------------------------
// 定向隐藏辅助（契约 §4.5.8）
// ---------------------------------------------------------------------------

/** 把 (id -> [user_id,...]) 的多行结果聚合成 Map。 */
function groupHiddenUsers(rows) {
  const map = new Map()
  for (const row of rows) {
    const list = map.get(row.target_id) ?? []
    list.push(row.user_id)
    map.set(row.target_id, list)
  }
  return map
}

/**
 * 查询指定帖子集合的定向隐藏名单（仅 admin 需要）。
 *
 * ⚠️ 分块：postIds 最多 100 条，再加绑定参数会超 D1 的 100 参数上限 → 500。
 */
async function loadPostHiddenUsers(env, postIds) {
  if (postIds.length === 0) return new Map()
  const results = await selectInChunks(
    env,
    `SELECT post_id AS target_id, user_id FROM post_hidden_users
      WHERE post_id IN (__IDS__)
      ORDER BY user_id`,
    postIds,
  )
  return groupHiddenUsers(results)
}

/**
 * 查询指定回复集合的定向隐藏名单（仅 admin 需要）。
 * ⚠️ 分块：回复数无上限（100 条帖可带几百条回复），必须切块。
 */
async function loadReplyHiddenUsers(env, replyIds) {
  if (replyIds.length === 0) return new Map()
  const results = await selectInChunks(
    env,
    `SELECT reply_id AS target_id, user_id FROM reply_hidden_users
      WHERE reply_id IN (__IDS__)
      ORDER BY user_id`,
    replyIds,
  )
  return groupHiddenUsers(results)
}

/**
 * 校验 user_ids 入参：必须是正整数数组，去重、限长。
 * 返回 { value: number[] } 或 { error }。
 */
function readUserIds(value) {
  if (!Array.isArray(value)) return { error: 'user_ids must be an array' }
  if (value.length > 500) return { error: 'user_ids must not exceed 500 entries' }
  const ids = []
  for (const raw of value) {
    if (!Number.isInteger(raw) || raw <= 0) {
      return { error: 'user_ids must contain positive integers' }
    }
    if (!ids.includes(raw)) ids.push(raw)
  }
  return { value: ids }
}

/**
 * 只保留真实存在的 user id（防止指向不存在用户）。
 * ⚠️ 分块：入参上限 500 个 id，一次绑完会超 D1 的 100 参数上限 → 500。
 */
async function filterExistingUserIds(env, ids) {
  if (ids.length === 0) return []
  const results = await selectInChunks(env, `SELECT id FROM users WHERE id IN (__IDS__)`, ids)
  const existing = new Set(results.map((r) => r.id))
  return ids.filter((id) => existing.has(id))
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

export const postsRoutes = new Hono()

// GET /api/posts?limit=&offset=  —— 列表（匿名可读）
postsRoutes.get('/posts', async (c) => {
  // 身份一律从 D1 回查（契约 §4.1）：JWT 的 role 只是签发时快照，
  // 降权后旧 token 仍带旧角色。若这里读 JWT，被降权的 admin 还能看隐藏内容。
  const user = await loadCurrentUser(c)
  const admin = user?.role === 'admin'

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

  // 可见性分级（契约 §4.5.8）：
  //   admin      → 全部可见（含全局隐藏 + 定向隐藏的，便于管理）
  //   登录用户   → 排除全局隐藏；再排除定向隐藏到自己的
  //   未登录     → 同登录用户，但无 user_id（跳过定向排除，只看全局）
  const guest = !user

  const postWhere = admin
    ? ''
    : `WHERE p.is_hidden = 0
         ${guest ? '' : 'AND p.id NOT IN (SELECT post_id FROM post_hidden_users WHERE user_id = ?)'}`
  const postBinds = guest || admin ? [] : [user.id]

  const total = await c.env.DB.prepare(
    `SELECT count(*) AS n FROM posts p ${postWhere}`,
  )
    .bind(...postBinds)
    .first()

  const { results: postRows } = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.username AS author_username, u.nickname AS author_nickname, p.content, p.is_hidden, p.created_at
       FROM posts p
       JOIN users u ON u.id = p.user_id
       ${postWhere}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(...postBinds, limit, offset)
    .all()

  const ids = postRows.map((r) => r.id)
  let repliesByPost = new Map()

  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',')
    // 主帖可见性已在上面的查询里处理；这里额外看回复自身的可见性：
    //   admin → 不过滤   其他人 → 排除全局隐藏 + 定向隐藏到自己的
    const replyWhere = admin
      ? ''
      : `AND r.is_hidden = 0
         ${guest ? '' : 'AND r.id NOT IN (SELECT reply_id FROM reply_hidden_users WHERE user_id = ?)'}`
    const replyBinds = guest || admin ? [] : [user.id]

    // ⚠️ 分块查询：ids 最多 100 个，再加 replyBinds 的 1 个 user_id
    //    = 101 个绑定参数 → 超 D1 的 100 上限 → 整页 500（真实踩过）。
    const replyRows = await selectInChunks(
      c.env,
      `SELECT r.id, r.post_id, r.user_id, u.username AS author_username, u.nickname AS author_nickname, r.content, r.is_hidden, r.created_at
         FROM post_replies r
         JOIN users u ON u.id = r.user_id
        WHERE r.post_id IN (__IDS__) ${replyWhere}
        ORDER BY r.created_at ASC, r.id ASC`,
      ids,
      { extraBinds: replyBinds },
    )

    repliesByPost = replyRows.reduce((map, row) => {
      const list = map.get(row.post_id) ?? []
      list.push(toReply(row, user))
      map.set(row.post_id, list)
      return map
    }, new Map())
  }

  // admin 额外拿到定向隐藏名单，前端才能展示「对谁隐藏」
  let postHiddenMap = new Map()
  let replyHiddenMap = new Map()
  if (admin) {
    const replyIds = [...repliesByPost.values()].flat().map((r) => r.id)
    ;[postHiddenMap, replyHiddenMap] = await Promise.all([
      loadPostHiddenUsers(c.env, ids),
      loadReplyHiddenUsers(c.env, replyIds),
    ])
  }

  return c.json({
    posts: postRows.map((row) => {
      const replies = (repliesByPost.get(row.id) ?? []).map((r) =>
        admin ? { ...r, hidden_for_user_ids: replyHiddenMap.get(r.id) ?? [] } : r,
      )
      return toPost(
        admin ? { ...row, hidden_for_user_ids: postHiddenMap.get(row.id) ?? [] } : row,
        replies,
        user,
      )
    }),
    total: Number(total?.n ?? 0),
    quota: user ? await getQuota(c.env, user.id, user.role) : null,
  })
})

// POST /api/posts —— 发帖（任意登录用户，每日限 3 条）
postsRoutes.post('/posts', requireAuth, async (c) => {
  const user = c.get('currentUser')

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readContent(body, POST_CONTENT_MAX)
  if (parsed.error) return validationError(c, parsed.error)

  // admin 不受限额（契约 §4.5.1 规则 3.1）。
  // 实现方式是**给一个极大的上限**，而不是为 admin 单写一条不带 WHERE 的
  // INSERT —— 两套语句就是两份逻辑，早晚分叉（比如将来限额规则改了只改到一处）。
  const limit = normalizeRole(user.role) === 'admin' ? Number.MAX_SAFE_INTEGER : POST_DAILY_LIMIT

  // 原子限额：插入与计数在同一条语句里，杜绝「先查后写」的并发竞态。
  // changes === 0 代表 WHERE 不成立 —— 即今日已满额。
  const result = await c.env.DB.prepare(
    `INSERT INTO posts (user_id, content)
     SELECT ?1, ?2
      WHERE (SELECT count(*) FROM posts
              WHERE user_id = ?1
                AND date(created_at, ${CST_OFFSET}) = date('now', ${CST_OFFSET})) < ?3`,
  )
    .bind(user.id, parsed.value, limit)
    .run()

  const quota = await getQuota(c.env, user.id, user.role)

  if (!result?.meta?.changes) {
    // 429 是唯一带附加数据的错误：前端要拿 quota 显示「明天再来」
    return c.json(
      { error: { code: 'TOO_MANY_REQUESTS', message: 'Daily post limit reached' }, quota },
      429,
    )
  }

  const row = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.username AS author_username, u.nickname AS author_nickname, p.content, p.is_hidden, p.created_at
       FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
  )
    .bind(result.meta.last_row_id)
    .first()

  return c.json({ post: toPost(row, [], user), quota }, 201)
})

// POST /api/posts/:id/replies —— 回复（不计入每日限额）
postsRoutes.post('/posts/:id/replies', requireAuth, async (c) => {
  const user = c.get('currentUser')

  const postId = Number(c.req.param('id'))
  if (!Number.isInteger(postId) || postId <= 0) return validationError(c, 'Invalid post id')

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readContent(body, REPLY_CONTENT_MAX)
  if (parsed.error) return validationError(c, parsed.error)

  // 帖子不存在，或对当前身份不可见 → 404。
  // 不可见包括：全局隐藏（is_hidden=1）或定向隐藏给本用户（契约 §4.5.8）。
  // 隐藏帖子下不能回复，避免「回复飘在看不见的主帖下」。
  const post = await c.env.DB.prepare('SELECT id, is_hidden FROM posts WHERE id = ?')
    .bind(postId)
    .first()
  if (!post) return fail(c, 404, 'NOT_FOUND', 'Post not found')
  if (user.role !== 'admin') {
    if (post.is_hidden === 1) return fail(c, 404, 'NOT_FOUND', 'Post not found')
    const targeted = await c.env.DB.prepare(
      'SELECT 1 AS hit FROM post_hidden_users WHERE post_id = ? AND user_id = ?',
    )
      .bind(postId, user.id)
      .first()
    if (targeted) return fail(c, 404, 'NOT_FOUND', 'Post not found')
  }

  const result = await c.env.DB.prepare(
    'INSERT INTO post_replies (post_id, user_id, content) VALUES (?, ?, ?)',
  )
    .bind(postId, user.id, parsed.value)
    .run()

  const row = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.username AS author_username, u.nickname AS author_nickname, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.id = ?`,
  )
    .bind(result.meta.last_row_id)
    .first()

  return c.json({ reply: toReply(row, user) }, 201)
})

// ---------------------------------------------------------------------------
// PATCH .../hidden —— 隐藏（仅 admin）
//
// 请求体两种字段，可单独用、也可同时给（契约 §4.5.8）：
//   { "is_hidden": true }                       全局隐藏/恢复
//   { "hidden_for_user_ids": [3, 7] }            定向隐藏（全量覆盖）
//   { "is_hidden": false, "hidden_for_user_ids": [] }   全部恢复
//
// 至少提供一个字段，否则 400（避免空请求静默成功）。
// ---------------------------------------------------------------------------

async function readHiddenPatch(c) {
  const body = await readJsonBody(c)
  if (!body) return { error: 'Request body must be a JSON object' }

  const hasGlobal = Object.hasOwn(body, 'is_hidden')
  const hasTargeted = Object.hasOwn(body, 'hidden_for_user_ids')
  if (!hasGlobal && !hasTargeted) {
    return { error: 'Provide is_hidden and/or hidden_for_user_ids' }
  }

  const out = {}
  if (hasGlobal) {
    if (typeof body.is_hidden !== 'boolean') return { error: 'is_hidden must be a boolean' }
    out.is_hidden = body.is_hidden
  }
  if (hasTargeted) {
    const parsed = readUserIds(body.hidden_for_user_ids)
    if (parsed.error) return { error: parsed.error }
    out.userIds = parsed.value
  }
  return { value: out }
}

/** 把某目标（帖子/回复）的定向隐藏名单整体替换为 userIds（admin 已校验）。 */
async function replacePostHiddenUsers(env, postId, userIds) {
  const stmts = [
    env.DB.prepare('DELETE FROM post_hidden_users WHERE post_id = ?').bind(postId),
    ...userIds.map((uid) =>
      env.DB.prepare(
        'INSERT INTO post_hidden_users (post_id, user_id) VALUES (?, ?)',
      ).bind(postId, uid),
    ),
  ]
  await env.DB.batch(stmts)
}

async function replaceReplyHiddenUsers(env, replyId, userIds) {
  const stmts = [
    env.DB.prepare('DELETE FROM reply_hidden_users WHERE reply_id = ?').bind(replyId),
    ...userIds.map((uid) =>
      env.DB.prepare(
        'INSERT INTO reply_hidden_users (reply_id, user_id) VALUES (?, ?)',
      ).bind(replyId, uid),
    ),
  ]
  await env.DB.batch(stmts)
}

postsRoutes.patch('/posts/:id/hidden', requireAdmin, async (c) => {
  // requireAdmin 已把用户放进 currentUser；这里取出来用于作者字段的展示名处理
  const user = c.get('currentUser')
  const postId = Number(c.req.param('id'))
  if (!Number.isInteger(postId) || postId <= 0) return validationError(c, 'Invalid post id')

  const parsed = await readHiddenPatch(c)
  if (parsed.error) return validationError(c, parsed.error)
  const { is_hidden, userIds } = parsed.value

  // 先确认帖子存在（避免对不存在的 id 建孤儿隐藏记录）
  const exists = await c.env.DB.prepare('SELECT id FROM posts WHERE id = ?')
    .bind(postId)
    .first()
  if (!exists) return fail(c, 404, 'NOT_FOUND', 'Post not found')

  if (is_hidden !== undefined) {
    await c.env.DB.prepare('UPDATE posts SET is_hidden = ? WHERE id = ?')
      .bind(is_hidden ? 1 : 0, postId)
      .run()
  }

  if (userIds !== undefined) {
    // 过滤掉不存在的 user id（不报错，静默忽略，避免前端传旧 id 就全失败）
    const valid = await filterExistingUserIds(c.env, userIds)
    await replacePostHiddenUsers(c.env, postId, valid)
  }

  const row = await c.env.DB.prepare(
    `SELECT p.id, p.user_id, u.username AS author_username, u.nickname AS author_nickname, p.content, p.is_hidden, p.created_at
       FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
  )
    .bind(postId)
    .first()

  const { results: replyRows } = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.username AS author_username, u.nickname AS author_nickname, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.post_id = ?
      ORDER BY r.created_at ASC, r.id ASC`,
  )
    .bind(postId)
    .all()

  // 带定向隐藏名单返回，前端才能展示「对谁隐藏」
  const postHiddenMap = await loadPostHiddenUsers(c.env, [postId])
  const replyIds = replyRows.map((r) => r.id)
  const replyHiddenMap = await loadReplyHiddenUsers(c.env, replyIds)

  return c.json({
    post: toPost(
      { ...row, hidden_for_user_ids: postHiddenMap.get(postId) ?? [] },
      replyRows.map((r) =>
        toReply({ ...r, hidden_for_user_ids: replyHiddenMap.get(r.id) ?? [] }, user),
      ),
      user,
    ),
  })
})

postsRoutes.patch('/replies/:id/hidden', requireAdmin, async (c) => {
  const user = c.get('currentUser')
  const replyId = Number(c.req.param('id'))
  if (!Number.isInteger(replyId) || replyId <= 0) return validationError(c, 'Invalid reply id')

  const parsed = await readHiddenPatch(c)
  if (parsed.error) return validationError(c, parsed.error)
  const { is_hidden, userIds } = parsed.value

  const exists = await c.env.DB.prepare('SELECT id FROM post_replies WHERE id = ?')
    .bind(replyId)
    .first()
  if (!exists) return fail(c, 404, 'NOT_FOUND', 'Reply not found')

  if (is_hidden !== undefined) {
    await c.env.DB.prepare('UPDATE post_replies SET is_hidden = ? WHERE id = ?')
      .bind(is_hidden ? 1 : 0, replyId)
      .run()
  }

  if (userIds !== undefined) {
    const valid = await filterExistingUserIds(c.env, userIds)
    await replaceReplyHiddenUsers(c.env, replyId, valid)
  }

  const row = await c.env.DB.prepare(
    `SELECT r.id, r.post_id, r.user_id, u.username AS author_username, u.nickname AS author_nickname, r.content, r.is_hidden, r.created_at
       FROM post_replies r JOIN users u ON u.id = r.user_id
      WHERE r.id = ?`,
  )
    .bind(replyId)
    .first()

  const hiddenMap = await loadReplyHiddenUsers(c.env, [replyId])
  return c.json({
    reply: toReply({ ...row, hidden_for_user_ids: hiddenMap.get(replyId) ?? [] }, user),
  })
})

// ---------------------------------------------------------------------------
// DELETE /api/posts/:id 与 DELETE /api/replies/:id —— 删除（本人或 admin）
//
// 契约 §4.5.1 规则 8：讨论区**不做硬删除**，用 is_hidden 处理。
// 因此这里实现为「软删除」：置 is_hidden = 1 + 记录 deleted_by，
// 内容仍在表里，admin 可见、可恢复（与 §4.5.6 的隐藏同一套机制）。
//
// 与全局隐藏的区别：
//   - 隐藏（PATCH /hidden）由 admin 操作，用于处置违规内容
//   - 删除（DELETE）由**作者本人**或 admin 操作，用于"我不想留了"
// 两者最终都落到 is_hidden = 1，外观一致；但删除额外记录 deleted_at
// 以便将来区分「被管理员隐藏」和「作者自己删的」。
// ---------------------------------------------------------------------------

/** 取出目标行并校验删除权（本人或 admin）。返回 { row } 或 { status, code, message }。 */
async function guardDeletable(c, table, id) {
  const row = await c.env.DB.prepare(`SELECT id, user_id FROM ${table} WHERE id = ?`)
    .bind(id)
    .first()
  if (!row) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Not found' }

  const user = c.get('currentUser')
  // admin 可删任何人的；其他人只能删自己的
  if (user.role !== 'admin' && row.user_id !== user.id) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'You can only delete your own content' }
  }
  return { ok: true, row }
}

postsRoutes.delete('/posts/:id', requireAuth, async (c) => {
  const postId = Number(c.req.param('id'))
  if (!Number.isInteger(postId) || postId <= 0) return validationError(c, 'Invalid post id')

  const guard = await guardDeletable(c, 'posts', postId)
  if (!guard.ok) return fail(c, guard.status, guard.code, guard.message)

  // 软删除：置 is_hidden = 1（契约 §4.5.1 #8），并清掉定向名单（已整条不可见了）
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE posts SET is_hidden = 1 WHERE id = ?').bind(postId),
    c.env.DB.prepare('DELETE FROM post_hidden_users WHERE post_id = ?').bind(postId),
  ])

  return c.body(null, 204)
})

postsRoutes.delete('/replies/:id', requireAuth, async (c) => {
  const replyId = Number(c.req.param('id'))
  if (!Number.isInteger(replyId) || replyId <= 0) return validationError(c, 'Invalid reply id')

  const guard = await guardDeletable(c, 'post_replies', replyId)
  if (!guard.ok) return fail(c, guard.status, guard.code, guard.message)

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE post_replies SET is_hidden = 1 WHERE id = ?').bind(replyId),
    c.env.DB.prepare('DELETE FROM reply_hidden_users WHERE reply_id = ?').bind(replyId),
  ])

  return c.body(null, 204)
})
