// ============================================================================
// src/news.js —— 新闻事件（news_events）
//
// 契约：docs/api-contract.md §4.2
//
// 硬约定（改之前先改契约）：
//   1. GET /api/news **匿名可读**，但必须在 SQL 层按可见性收窄
//      （getVisibilityFilter）：未登录只看 public；登录非 admin 看 public+internal；
//      admin 不过滤。绝不能查全量再在前端隐藏。
//   2. POST /api/news 需要 **co-creator 及以上**；read-only 一律 403。
//   3. author_id **由服务端从 D1 回查到的 currentUser 取**，请求体里的同名字段
//      一律忽略 —— 否则任何人都能伪造作者，归属校验（guardOwnership）形同虚设。
//   4. 身份一律来自 D1 回查（loadCurrentUser），不信 JWT 里的 role 快照。
// ============================================================================

import { Hono } from 'hono'
import {
  authorFieldsOf,
  hasRoleAtLeast,
  loadCurrentUser,
  normalizeRole,
  requireAuth,
} from './auth.js'
import { getVisibilityFilter, getHiddenFilter, guardOwnership, ownershipError, loadHiddenUsers } from './rbac.js'
import { saveRevision, snapshotBeforeWrite } from './revisions.js'

export const newsRoutes = new Hono()

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const CONTENT_MAX = 5000
const LOCATION_MAX = 200
const TIME_LABEL_MAX = 50
const VISIBILITIES = Object.freeze(['public', 'internal', 'admin_only'])
// 时间形态（迁移 0010）：精确时间 / 精确到天 / 时间区间
const TIME_MODES = Object.freeze(['exact', 'day', 'range'])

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

/**
 * 规范化时间字段为 UTC ISO 8601（契约 §4.2：time 必须是 ISO 8601）。
 *
 * 接受任意 `Date` 能解析的字符串，但**拒绝纯数字**（`new Date('123')` 会被
 * 解析成 123 年，是个隐蔽的坑）。返回 'YYYY-MM-DDTHH:MM:SS.sssZ'，与
 * 库里其它时间字段的呈现口径一致。
 *
 * @returns {string|null} 合法则返回规范化 ISO 字符串，否则 null
 */
function normalizeTime(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (raw.length === 0) return null
  if (/^\d+$/.test(raw)) return null
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) return null
  return new Date(ms).toISOString()
}

/**
 * 规范化「只有日期」的时间（时间形态 day / range，契约 §4.2）。
 *
 * 只接受 `YYYY-MM-DD`（Date 解析器对 `2024/1/5`、`Jan 5` 等宽松写法也能解析，
 * 但那是本地时区/歧义格式，统一拒绝，避免同一条记录在不同时区落到不同天）。
 *
 * @returns {string|null} 合法则原样返回 'YYYY-MM-DD'，否则 null
 */
function normalizeDate(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
  const ms = Date.parse(`${raw}T00:00:00.000Z`)
  if (Number.isNaN(ms)) return null
  // 拒绝不存在的日期（如 2024-02-30 会被 Date 解析成 3 月 1 日）：回写后必须与原文一致
  if (new Date(ms).toISOString().slice(0, 10) !== raw) return null
  return raw
}

// ---------------------------------------------------------------------------
// 行 → JSON
// ---------------------------------------------------------------------------

/**
 * row → JSON。viewer 只用于作者展示（契约 §3.3.1）。
 *
 * time_label（自定义时间词条）非空时，前端应显示词条而不是 time ——
 * 服务端两个都返回，由前端决定怎么排版（见 public/js/news.js）。
 */
const toNews = (row, viewer) => ({
  id: row.id,
  time: row.time,
  time_mode: row.time_mode ?? 'exact',
  range_end: row.range_end ?? null,
  time_label: row.time_label ?? null,
  sort_position: row.sort_position ?? null,
  location: row.location,
  content: row.content,
  ...authorFieldsOf(row, viewer),
  visibility: row.visibility,
  created_at: row.created_at,
})

// ---------------------------------------------------------------------------
// 分页（契约 §5）
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// GET /api/news?limit=&offset=  —— 列表（匿名可读，按可见性收窄）
// ---------------------------------------------------------------------------

newsRoutes.get('/news', async (c) => {
  // 身份来自 D1 回查：被降权的 admin 此刻只能看到 public+internal
  const user = await loadCurrentUser(c)

  const paging = readPaging(c)
  if (paging.error) return validationError(c, paging.error)
  const { limit, offset } = paging

  // 可见性过滤必须进 SQL —— 查全量再过滤等于把数据发出去了（契约 §4.1.1）
  const vis = getVisibilityFilter(user, 'n.visibility')
  // 定向隐藏（契约 §4.8）：与 visibility 叠加，不是替代
  const hid = getHiddenFilter(user, 'news', 'n.id')
  const whereSql = `${vis.sql} AND ${hid.sql}`
  const whereParams = [...vis.params, ...hid.params]

  // total = 当前身份可见的总数（契约 §5），与列表用同一套过滤条件
  const totalRow = await c.env.DB.prepare(
    `SELECT count(*) AS n FROM news_events n WHERE ${whereSql}`,
  )
    .bind(...whereParams)
    .first()

  // 排序规则（契约 §4.2，迁移 0008 起）：
  //   先把按旧规则排好的列表（time DESC, id DESC）读出来；
  //   sort_position = k 表示「插到第 k 条未定位新闻之后」（k = 未定位新闻的序号，
  //   取 0 表示置顶），所以最终顺序 = 未定位新闻里第 k 条之后夹着那条定位新闻。
  //   这样「插入位置」下拉里的「在第 k 条（…）之后」与实际落点严格一致；
  //   定位值大于末尾的自动落到列表最后。
  //   仍分两次查询是为了让 LIMIT/OFFSET 作用在**最终顺序**上。
  const allRows = await c.env.DB.prepare(
    `SELECT n.id, n.time, n.time_mode, n.range_end, n.time_label, n.sort_position, n.location,
            n.content, n.author_id, u.username AS author_username, u.nickname AS author_nickname,
            n.visibility, n.created_at
       FROM news_events n
       JOIN users u ON u.id = n.author_id
      WHERE ${whereSql}
      ORDER BY n.time DESC, n.id DESC`,
  )
    .bind(...whereParams)
    .all()

  const timed = allRows.results.filter((r) => typeof r.sort_position === 'number')
  const unpositioned = allRows.results.filter((r) => typeof r.sort_position !== 'number')
  const ordered = [...unpositioned]
  for (const r of timed.sort((a, b) => a.sort_position - b.sort_position)) {
    const k = Math.max(0, Math.min(r.sort_position, unpositioned.length))
    ordered.splice(k, 0, r)
  }
  const results = ordered.slice(offset, offset + limit)

  // admin 额外拿到隐藏名单，管理页才能展示与编辑（契约 §4.8）
  let hiddenMap = new Map()
  if (normalizeRole(user?.role) === 'admin' && results.length > 0) {
    hiddenMap = await loadHiddenUsers(c.env, 'news')
  }

  return c.json({
    news: results.map((row) =>
      normalizeRole(user?.role) === 'admin'
        ? { ...toNews(row, user), hidden_for_user_ids: hiddenMap.get(row.id) ?? [] }
        : toNews(row, user),
    ),
    total: Number(totalRow?.n ?? 0),
  })
})

// ---------------------------------------------------------------------------
// POST /api/news —— 发布（co-creator 及以上）
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 入参校验（POST 与 PUT 共用）
// ---------------------------------------------------------------------------

/**
 * 解析新闻载荷。POST 与 PUT 形状完全相同，因此校验只写一遍 ——
 * 两套实现最容易出现「新建时校验严、编辑时校验宽」的不一致。
 *
 * 时间形态（契约 §4.2，迁移 0010）有三种：
 *   1. exact —— 精确时间：body.time 是 ISO 8601。
 *   2. day   —— 精确到天：body.time 是 'YYYY-MM-DD'，服务端归一为当天 00:00:00 UTC
 *               （按天倒序排序即可）。全天事件。
 *   3. range —— 时间区间：body.time 是区间头一天、body.range_end 是区间最后一天
 *               （都是 'YYYY-MM-DD'，range_end 必须 ≥ time）。**以区间头一天（time）
 *               排序**；range_end 只用于展示（「A ~ B」）。
 *   新的 range 模式里，body.range_end 在 PUT 时是必填的（整条覆盖语义，与 POST 相同）。
 *
 * time_label（显示用时间词条）在**每种形态下都是选填**：有则列表优先显示词条，
 * 没有则显示算出来的时间文本（精确时间戳 / 日期 / 区间）。
 *
 * 兼容旧调用：不传 time_mode 时按 exact 处理；只传 time_label 不传 time 时按旧行为
 * 用录入时间兜底（排序键），以便旧客户端/脚本仍能工作。
 *
 * @returns {{time:string, time_mode:string, range_end:string|null, time_label:string|null, sort_position:number|null, content:string, location:string|null, visibility:string} | {error:string}}
 */
function readNewsBody(body) {
  // time_mode（可选，缺省 exact）
  let timeMode = 'exact'
  if (body.time_mode !== undefined && body.time_mode !== null && body.time_mode !== '') {
    if (!TIME_MODES.includes(body.time_mode)) {
      return { error: `time_mode must be one of ${TIME_MODES.join(', ')}` }
    }
    timeMode = body.time_mode
  }

  // time_label（可选，所有形态通用）：显示用时间词条。空串 = 清除词条。
  let timeLabel = null
  if (body.time_label !== undefined && body.time_label !== null) {
    if (typeof body.time_label !== 'string') {
      return { error: 'time_label must be a string' }
    }
    const trimmed = body.time_label.trim()
    if (trimmed.length > TIME_LABEL_MAX) {
      return { error: `time_label must be at most ${TIME_LABEL_MAX} characters` }
    }
    timeLabel = trimmed.length > 0 ? trimmed : null
  }

  // time：按形态解析
  let time = null
  let rangeEnd = null
  if (timeMode === 'range') {
    time = normalizeDate(body.time)
    if (!time) return { error: 'time must be a valid date (YYYY-MM-DD) for time_mode=range' }
    rangeEnd = normalizeDate(body.range_end)
    if (!rangeEnd) return { error: 'range_end must be a valid date (YYYY-MM-DD) for time_mode=range' }
    if (rangeEnd < time) return { error: 'range_end must be on or after time' }
    // 排序键 = 区间头一天 00:00:00 UTC（「以区间头一天排序」）
    time = `${time}T00:00:00.000Z`
  } else if (timeMode === 'day') {
    const d = normalizeDate(body.time)
    if (!d) return { error: 'time must be a valid date (YYYY-MM-DD) for time_mode=day' }
    time = `${d}T00:00:00.000Z`
  } else {
    // exact：body.time 是 ISO 8601；允许省略（旧行为：用录入时间兜底）
    if (body.time !== undefined && body.time !== null && String(body.time).trim() !== '') {
      time = normalizeTime(body.time)
      if (!time) return { error: 'time must be a valid ISO 8601 string' }
    }
    if (!time) {
      if (!timeLabel) return { error: 'time must be a valid ISO 8601 string' }
      // 只有词条：排序键取录入时间（此时此刻），显示值用词条。
      time = new Date().toISOString()
    }
  }

  // sort_position（可选）：插入位置，**所有形态都可以指定**（不再只限词条新闻）。
  //   null/缺省 → 按默认排序（time DESC）；
  //   0 = 置顶（插到第 0 条未定位新闻之前）；正整数 k = 插到第 k 条未定位新闻之后。
  let sortPosition = null
  if (body.sort_position !== undefined && body.sort_position !== null && body.sort_position !== '') {
    const rawPos = typeof body.sort_position === 'string' ? Number(body.sort_position) : body.sort_position
    if (typeof rawPos !== 'number' || !Number.isInteger(rawPos) || rawPos < 0) {
      return { error: 'sort_position must be a non-negative integer' }
    }
    sortPosition = rawPos
  }

  if (typeof body.content !== 'string') {
    return { error: 'content must be a string' }
  }
  const content = body.content.trim()
  if (content.length === 0) return { error: 'content must not be empty' }
  if (content.length > CONTENT_MAX) {
    return { error: `content must be at most ${CONTENT_MAX} characters` }
  }

  // location 可空（契约 §4.2）：缺省/null 存 NULL，空串也归一成 NULL
  let location = null
  if (body.location !== undefined && body.location !== null) {
    if (typeof body.location !== 'string') {
      return { error: 'location must be a string' }
    }
    const trimmed = body.location.trim()
    if (trimmed.length > LOCATION_MAX) {
      return { error: `location must be at most ${LOCATION_MAX} characters` }
    }
    location = trimmed.length > 0 ? trimmed : null
  }

  // visibility 缺省 public；显式给出则必须在枚举内（DB 的 CHECK 也兜底）
  let visibility = 'public'
  if (body.visibility !== undefined && body.visibility !== null) {
    if (!VISIBILITIES.includes(body.visibility)) {
      return { error: `visibility must be one of ${VISIBILITIES.join(', ')}` }
    }
    visibility = body.visibility
  }

  return {
    time,
    time_mode: timeMode,
    range_end: rangeEnd,
    time_label: timeLabel,
    sort_position: sortPosition,
    content,
    location,
    visibility,
  }
}

// ---------------------------------------------------------------------------
// POST /api/news —— 发布（co-creator 及以上）
// ---------------------------------------------------------------------------

newsRoutes.post('/news', requireAuth, async (c) => {
  const user = c.get('currentUser')

  // 操作权：至少 co-creator（契约 §4.2）。read-only → 403
  if (!hasRoleAtLeast(user, 'co-creator')) {
    return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
  }

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readNewsBody(body)
  if (parsed.error) return validationError(c, parsed.error)
  const { time, time_mode, range_end, time_label, sort_position, content, location, visibility } = parsed

  // author_id 只取服务端回查到的 id —— body 里的 author_id 被彻底忽略（契约 §4.2）
  const row = await c.env.DB.prepare(
    `INSERT INTO news_events (time, time_mode, range_end, time_label, sort_position, location, content, author_id, visibility)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id, time, time_mode, range_end, time_label, sort_position, location, content, author_id, visibility, created_at`,
  )
    .bind(time, time_mode, range_end, time_label, sort_position, location, content, user.id, visibility)
    .first()

  // POST 是本人刚建自己的内容，viewer 传 user（本人会拿到自己的展示名）
  return c.json(
    {
      news: toNews(
        { ...row, author_username: user.username, author_nickname: user.nickname },
        user,
      ),
    },
    201,
  )
})

// ---------------------------------------------------------------------------
// PUT /api/news/:id —— 编辑（本人或 admin，契约 §4.2）
// ---------------------------------------------------------------------------

newsRoutes.put('/news/:id', requireAuth, async (c) => {
  const user = c.get('currentUser')
  if (!hasRoleAtLeast(user, 'co-creator')) {
    return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
  }

  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return fail(c, 404, 'NOT_FOUND', 'Not found')

  // 归属与可见性一次校完：不可见→404、他人内容→403、admin→放行
  const guard = await guardOwnership(c, 'news', id)
  if (!guard.ok) return ownershipError(c, guard)

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const parsed = readNewsBody(body)
  if (parsed.error) return validationError(c, parsed.error)
  const { time, time_mode, range_end, time_label, sort_position, content, location, visibility } = parsed

  // 快照（W8）：存一份**旧内容**，补上「后写覆盖丢内容」。
  // 必须自己回查完整行 —— guard.row 只含 id / author_id / visibility。
  await snapshotBeforeWrite(c.env, 'news', id, user.id)

  // 注意：**不改 author_id**（编辑不改变原作者），也不改 created_at。
  // news_events 表没有 updated_at 列，所以编辑后没有额外时间戳。
  await c.env.DB.prepare(
    `UPDATE news_events
        SET time = ?, time_mode = ?, range_end = ?, time_label = ?, sort_position = ?,
            location = ?, content = ?, visibility = ?
      WHERE id = ?`,
  )
    .bind(time, time_mode, range_end, time_label, sort_position, location, content, visibility, id)
    .run()

  // 回读一次，保证响应反映库中事实（不靠拼请求体）
  const row = await c.env.DB.prepare(
    `SELECT n.id, n.time, n.time_mode, n.range_end, n.time_label, n.sort_position, n.location,
            n.content, n.author_id, u.username AS author_username, u.nickname AS author_nickname,
            n.visibility, n.created_at
       FROM news_events n JOIN users u ON u.id = n.author_id
      WHERE n.id = ?`,
  )
    .bind(id)
    .first()

  return c.json({ news: toNews(row, user) })
})

// ---------------------------------------------------------------------------
// DELETE /api/news/:id —— 删除（本人或 admin，契约 §4.4）
// ---------------------------------------------------------------------------

newsRoutes.delete('/news/:id', requireAuth, async (c) => {
  const user = c.get('currentUser')
  if (!hasRoleAtLeast(user, 'co-creator')) {
    return fail(c, 403, 'FORBIDDEN', 'co-creator role required')
  }

  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return fail(c, 404, 'NOT_FOUND', 'Not found')

  // 与 Wiki 同一套：不可见→404、他人内容→403、admin→放行
  const guard = await guardOwnership(c, 'news', id)
  if (!guard.ok) return ownershipError(c, guard)

  // 快照（W8）：新闻没有 PUT，但**删除是硬删除**，删了就真没了。
  // 存一份快照让「误删」可救 —— 这是快照机制真正能救命的场景。
  await snapshotBeforeWrite(c.env, 'news', id, user.id)

  await c.env.DB.prepare('DELETE FROM news_events WHERE id = ?').bind(id).run()

  return c.body(null, 204)
})
