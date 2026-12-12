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
import { requireAdmin } from './auth.js'
import { CONTENT_TYPES, isContentType } from './rbac.js'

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
  news: 'n.id, n.time, n.location, n.content, n.author_id, u.email AS author_email, n.visibility, n.created_at',
  biographies:
    'd.id, d.title, d.content, d.author_id, u.email AS author_email, d.visibility, d.created_at, d.updated_at',
  events:
    'd.id, d.title, d.content, d.author_id, u.email AS author_email, d.visibility, d.created_at, d.updated_at',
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

  return c.json({ [RESPONSE_KEY[type]]: updated })
})
