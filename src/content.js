// ============================================================================
// src/content.js —— 内容可见性调整（管理员）
//
// 契约：docs/api-contract.md §4.7
//
// 硬约定（改之前先改契约）：
//   1. 表名**永远不来自用户输入** —— 只经由 rbac.js 的 CONTENT_TYPES 白名单
//      映射。type 不在白名单里直接 404，绝不把请求里的字符串拼进 SQL。
//      这是本文件唯一真正危险的点，W4 的 wiki.js 也是同一套做法。
//   2. 仅 admin。可见性收窄是管理动作，因此**不做归属校验**
//      （与 PUT 不同：PUT 改的是内容，这里改的是谁能看见）。
//   3. **不碰 updated_at**：它标记内容变更。改一下可见性就让条目显示成
//      「刚刚编辑过」，会误导编辑者以为内容被改动。
//   4. 响应键名沿用各栏目既有口径（news / biography / event），
//      不为了整齐在这里另起一套。
// ============================================================================

import { Hono } from 'hono'
import { authorFieldsOf, requireAdmin } from './auth.js'
import { CONTENT_TYPES, isContentType } from './rbac.js'
import { insertRowsInChunks, selectInChunks } from './sql.js'

export const contentRoutes = new Hono()

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const VISIBILITIES = Object.freeze(['public', 'internal', 'admin_only'])

/**
 * type → 响应键名。必须与各栏目列表接口的键名一致（契约 §4.7.2），
 * 否则前端要从同一个端点按 type 分支解析两种字段名。
 */
const RESPONSE_KEY = Object.freeze({
  news: 'news',
  biographies: 'biography',
  events: 'event',
})

/**
 * 各表的查询列。news_events 有 time/location，两张 Wiki 表有 title。
 * 分开写而不是取 *，避免将来加列时把内部字段（如 is_hidden）带出去。
 */
const SELECT_COLUMNS = Object.freeze({
  news: 'n.id, n.time, n.time_mode, n.range_end, n.time_label, n.location, n.content, n.author_id, u.username AS author_username, u.nickname AS author_nickname, n.visibility, n.created_at',
  biographies:
    'd.id, d.title, d.content, d.author_id, u.username AS author_username, u.nickname AS author_nickname, d.visibility, d.created_at, d.updated_at',
  events:
    'd.id, d.title, d.content, d.author_id, u.username AS author_username, u.nickname AS author_nickname, d.visibility, d.created_at, d.updated_at',
})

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

/**
 * 行 → 对外形状：作者字段统一走 authorFieldsOf（契约 §3.3.1）。
 * content.js 的所有响应都是 admin 操作返回的，因此 viewer 恒为 admin。
 */
function withAuthorFields(row, viewer) {
  const { author_username, author_nickname, ...rest } = row
  return {
    ...rest,
    ...authorFieldsOf({ author_id: row.author_id, author_username, author_nickname }, viewer),
  }
}

/** 读取单条内容，返回行或 null。表名来自白名单，别名统一用 n / d。 */
async function selectOne(env, type, id) {
  const { table } = CONTENT_TYPES[type]
  const alias = type === 'news' ? 'n' : 'd'
  return env.DB.prepare(
    `SELECT ${SELECT_COLUMNS[type]}
       FROM ${table} ${alias}
       JOIN users u ON u.id = ${alias}.author_id
      WHERE ${alias}.id = ?`,
  )
    .bind(id)
    .first()
}

// ---------------------------------------------------------------------------
// PATCH /api/content/:type/:id/visibility —— 仅 admin
// ---------------------------------------------------------------------------

contentRoutes.patch('/content/:type/:id/visibility', requireAdmin, async (c) => {
  const viewer = c.get('currentUser')
  const type = c.req.param('type')

  // 非白名单类型按 404 处理（契约 §4.7.1 #1）：
  // 返回 400 等于告诉对方「这个参数名存在但值不对」，404 更少泄露。
  if (!isContentType(type)) {
    return fail(c, 404, 'NOT_FOUND', 'Unknown content type')
  }

  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) {
    return fail(c, 404, 'NOT_FOUND', 'Content not found')
  }

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  if (typeof body.visibility !== 'string' || !VISIBILITIES.includes(body.visibility)) {
    return validationError(c, `visibility must be one of: ${VISIBILITIES.join(', ')}`)
  }
  const visibility = body.visibility

  const { table } = CONTENT_TYPES[type]

  // 先确认存在，才能把「不存在」与「更新成功但值没变」区分开。
  const existing = await selectOne(c.env, type, id)
  if (!existing) return fail(c, 404, 'NOT_FOUND', 'Content not found')

  // 故意不写 updated_at（契约 §4.7.1 #7）
  await c.env.DB.prepare(`UPDATE ${table} SET visibility = ? WHERE id = ?`)
    .bind(visibility, id)
    .run()

  // 回读一次，保证响应里的 visibility 与库中事实一致（不靠回显请求体）
  const updated = await selectOne(c.env, type, id)

  return c.json({ [RESPONSE_KEY[type]]: withAuthorFields(updated, viewer) })
})

// ---------------------------------------------------------------------------
// PATCH /api/content/:type/:id/hidden —— 定向隐藏（契约 §4.8，仅 admin）
// ---------------------------------------------------------------------------

/**
 * 整组覆盖某条内容的隐藏名单。
 *
 * 为什么是「整组覆盖」而不是「增删单个」：前端一次提交完整名单，
 * 同时完成「取消张三 + 新增李四」，避免先 DELETE 后 INSERT 两条请求
 * 之间露出中间态（那段时间谁都能看到）。
 */
contentRoutes.patch('/content/:type/:id/hidden', requireAdmin, async (c) => {
  const viewer = c.get('currentUser')
  const type = c.req.param('type')
  if (!isContentType(type)) {
    return fail(c, 404, 'NOT_FOUND', 'Unknown content type')
  }

  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) {
    return fail(c, 404, 'NOT_FOUND', 'Content not found')
  }

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  if (!Array.isArray(body.user_ids)) {
    return validationError(c, 'user_ids must be an array of integers')
  }
  // 去重 + 校验类型。非整数一律 400（那是调用方写错了，不该静默吞掉）
  const rawIds = body.user_ids
  if (!rawIds.every((v) => Number.isInteger(v) && v > 0)) {
    return validationError(c, 'user_ids must be an array of positive integers')
  }
  const requestedIds = [...new Set(rawIds)]

  // 目标内容必须存在（不可见也算不存在 → 404，与其它管理端点一致）
  const existing = await selectOne(c.env, type, id)
  if (!existing) return fail(c, 404, 'NOT_FOUND', 'Content not found')

  // 只保留真实存在的 user_id。刚被删号的用户会让整组操作失败，
  // 但那不是管理员的错 —— 静默丢弃更合理（契约 §4.8.2）。
  let validIds = []
  if (requestedIds.length > 0) {
    // ⚠️ 分块：user_ids 没有上限，一次绑完会超 D1 的 100 参数上限 → 500。
    const results = await selectInChunks(c.env, `SELECT id FROM users WHERE id IN (__IDS__)`, requestedIds)
    const validSet = new Set(results.map((r) => r.id))
    validIds = requestedIds.filter((v) => validSet.has(v))
  }

  // 整组覆盖：先清空再插入。两条语句按顺序执行（D1 单库串行），
  // 中间态极短且只影响「隐藏名单」，不会让原本不可见的内容变可见。
  await c.env.DB.prepare(
    'DELETE FROM content_hidden_users WHERE type = ? AND content_id = ?',
  )
    .bind(type, id)
    .run()

  if (validIds.length > 0) {
    // ⚠️ 分块插入：每行 3 个占位符，>33 个用户就会超 D1 的 100 参数上限 → 500。
    await insertRowsInChunks(
      c.env,
      `INSERT INTO content_hidden_users (type, content_id, user_id) VALUES __VALUES__`,
      validIds.map((uid) => [type, id, uid]),
      3,
    )
  }

  // 回读库中真实结果（不回显请求体，丢弃了哪些 user_id 也能看出来）
  const { results: finalRows } = await c.env.DB.prepare(
    'SELECT user_id FROM content_hidden_users WHERE type = ? AND content_id = ? ORDER BY user_id',
  )
    .bind(type, id)
    .all()

  return c.json({ hidden_for_user_ids: finalRows.map((r) => r.user_id) })
})
