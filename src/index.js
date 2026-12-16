// ============================================================================
// src/index.js —— Hono 入口
//
// 依据：concept/detailed-W1.md §5、docs/api-contract.md §3 / §4.2 / §4.5
//
// 已实现范围：
//   W1  探活 + signup/login/me 三端点 + 全局错误处理
//   W2  RBAC 四件套（auth.js）+ /api/admin/* 整段挂载（admin.js）
//   D1  讨论区（posts.js）
//   W3  新闻事件（news.js），传记 / 事件记录在 W4
//   W4  两个 Wiki 栏目 biographies / events（wiki.js）
//   W7  反馈 feedbacks（feedback.js）+ 可见性调整（content.js）
// ============================================================================

import { Hono } from 'hono'
import {
  DEFAULT_ROLE,
  NICKNAME_MAX,
  attachUser,
  displayNameOf,
  hashPassword,
  requireAuth,
  signJwt,
  unauthorizedResponse,
  verifyPassword,
} from './auth.js'
import { postsRoutes } from './posts.js'
import { adminRoutes } from './admin.js'
import { newsRoutes } from './news.js'
import { wikiRoutes } from './wiki.js'
import { feedbackRoutes } from './feedback.js'
import { contentRoutes } from './content.js'

const app = new Hono()

// ---------------------------------------------------------------------------
// 响应辅助（错误形状统一走契约 §2）
// ---------------------------------------------------------------------------

const fail = (c, status, code, message) => c.json({ error: { code, message } }, status)

const validationError = (c, message) => fail(c, 400, 'VALIDATION_ERROR', message)

/** users 行 → 对外形状。绝不把 password_hash 带出去。 */
const toPublicUser = (row) => ({
  id: row.id,
  username: row.username, // 仅用于 /api/me 与登录响应 —— 那是“本人看自己”
  nickname: row.nickname ?? null,
  display_name: displayNameOf(row),
  role: row.role,
  created_at: row.created_at,
})

// ---------------------------------------------------------------------------
// 输入校验（契约 §3.1 / §3.2）
// 手写 if 足够，不引入 schema 校验库（detailed-W1.md §5.4）。
// ---------------------------------------------------------------------------

const USERNAME_MIN = 3
const USERNAME_MAX = 32
// 允许 Unicode 字母 / 数字 / 下划线 / 连字符 / 点；中文用户名也放行。
const USERNAME_RE = /^[\p{L}\p{N}_.-]+$/u

/**
 * 返回校验后的用户名，或 null（契约 §3.1）。
 *   - trim() 后长度 3~32
 *   - 只允许 字母 / 数字 / 下划线 / 连字符 / 点
 * 不做大小写归一：库里按 COLLATE NOCASE 匹配，"Alice" 与 "alice" 是同一个账号，
 * 但展示时保留用户自己写的大小写。
 */
function normalizeUsername(value) {
  if (typeof value !== 'string') return null
  const username = value.trim()
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) return null
  if (!USERNAME_RE.test(username)) return null
  return username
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
// 路由
// ---------------------------------------------------------------------------

// 全局解析 token，失败不中断（契约 §12；W2 的公开读接口依赖这个语义）
app.use('/api/*', attachUser)

// ---------------------------------------------------------------------------
// 安全响应头（W8 安全收口）
// ---------------------------------------------------------------------------
// 此前全站没有任何安全头 —— 默认值下页面可被任意站点 iframe 嵌套，
// MIME 也可能被浏览器猜成可执行类型。这几项成本极低、没有兼容性风险：
//
//   X-Content-Type-Options 禁止 MIME 嗅探（防止 .txt 被当脚本执行）
//   X-Frame-Options        禁止被 iframe 嵌套（防点击劫持）
//   Referrer-Policy        跨站时不带上完整路径（token 不在 URL 里，但纵深防御）
//   Content-Security-Policy
//     注意：不能用 'unsafe-inline' 的严格版本 —— 页面里的脚本都是外部
//     <script type="module" src>，理论可行；但 wrangler 本地开发与
//     Cloudflare 注入的运行时脚本可能在严格 CSP 下报错，且一旦 CSP 写错
//     就是整站白屏。因此这里只限制最危险的几项（frame-ancestors /
//     base-uri / object-src），**不限制 script-src**，留待后续专项收紧。
app.use('*', async (c, next) => {
  await next()
  const h = c.res.headers
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('X-Frame-Options', 'DENY')
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  h.set('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'")
})

app.get('/api/health', async (c) => {
  const out = { ok: true, ts: new Date().toISOString(), db: 'unknown' }
  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first()
    out.db = 'ok'
  } catch {
    // D1 尚未建库/未填 database_id 时不应让探活 500，降级为标记
    out.db = 'unavailable'
  }
  return c.json(out)
})

// POST /api/signup —— 注册（契约 §3.1）
app.post('/api/signup', async (c) => {
  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  const username = normalizeUsername(body.username)
  if (!username) {
    return validationError(
      c,
      `Username must be ${USERNAME_MIN}-${USERNAME_MAX} characters (letters, digits, _ - .)`,
    )
  }

  if (typeof body.password !== 'string' || body.password.length < 8) {
    return validationError(c, 'Password must be at least 8 characters')
  }

  // 硬性约定：请求体里的 role 一律忽略，固定 read-only（防自我提权）
  const passwordHash = await hashPassword(body.password)

  try {
    const row = await c.env.DB.prepare(
      `INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)
       RETURNING id, username, role, created_at`,
    )
      .bind(username, passwordHash, DEFAULT_ROLE)
      .first()

    return c.json({ user: toPublicUser(row) }, 201)
  } catch (err) {
    // UNIQUE 冲突 → 409（契约 §3.1）。D1 把 SQLite 的报错塞在 message 里。
    if (/UNIQUE constraint failed/i.test(String(err?.message ?? err))) {
      return fail(c, 409, 'CONFLICT', 'Username already exists')
    }
    throw err
  }
})

// POST /api/login —— 登录（契约 §3.2）
app.post('/api/login', async (c) => {
  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  // 登录这里不做用户名格式校验：字段缺失/类型错才算 400，
  // 格式合法但不存在走下面的统一 401，避免把「校验规则」当成账号存在性的探针。
  if (typeof body.username !== 'string' || typeof body.password !== 'string') {
    return validationError(c, 'username and password are required')
  }

  // COLLATE NOCASE：用户名大小写不敏感，"Alice" 与 "alice" 是同一个账号。
  const username = body.username.trim()
  const row = await c.env.DB.prepare(
    'SELECT id, username, role, password_hash, token_version FROM users WHERE username = ? COLLATE NOCASE',
  )
    .bind(username)
    .first()

  // 防账号枚举：用户名不存在与密码错误返回**完全相同的**响应。
  // 即使用户不存在也跑一次哈希校验，抹平耗时差异。
  const DURATION_PAD_HASH =
    'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  const ok = await verifyPassword(body.password, row?.password_hash ?? DURATION_PAD_HASH)
  if (!row || !ok) {
    return unauthorizedResponse(c, 'Invalid username or password')
  }

  // 把库里的 token_version 签进 token（W8）：以后该用户被改角色，
  // 库里的值 +1，这枚 token 立即失效。
  const token = await signJwt(
    { sub: row.id, username: row.username, role: row.role, tv: row.token_version ?? 0 },
    c.env,
  )
  return c.json({ token, user: { id: row.id, username: row.username, role: row.role } })
})

// GET /api/me —— 当前用户（契约 §3.3）
app.get('/api/me', requireAuth, async (c) => {
  const payload = c.get('user')
  // 必须回查 D1，role 以库为准（契约 §3.3；JWT 里的 role 只是签发时快照）
  const row = await c.env.DB.prepare(
    'SELECT id, username, nickname, role, created_at FROM users WHERE id = ?',
  )
    .bind(payload.sub)
    .first()

  // 用户被删 / id 不存在 → 401，不是 404（不把内部状态暴露成资源语义）
  if (!row) return unauthorizedResponse(c, 'User not found')

  return c.json({ user: toPublicUser(row) })
})

// PATCH /api/me —— 修改自己的昵称（契约 §3.3）
app.patch('/api/me', requireAuth, async (c) => {
  const user = c.get('currentUser')

  const body = await readJsonBody(c)
  if (!body) return validationError(c, 'Request body must be a JSON object')

  if (typeof body.nickname !== 'string') {
    return validationError(c, 'nickname must be a string')
  }
  // 空串 = 清除昵称（回退为用户名）。trim 后再判长度，避免全是空格。
  const nickname = body.nickname.trim()
  if (nickname.length > NICKNAME_MAX) {
    return validationError(c, `nickname must be at most ${NICKNAME_MAX} characters`)
  }

  // 清除时存 NULL，不是空串 —— 让“没设昵称”只有一种表示。
  await c.env.DB.prepare('UPDATE users SET nickname = ? WHERE id = ?')
    .bind(nickname.length > 0 ? nickname : null, user.id)
    .run()

  const row = await c.env.DB.prepare(
    'SELECT id, username, nickname, role, created_at FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first()

  return c.json({ user: toPublicUser(row) })
})

// 新闻事件（契约 §4.2）。匿名可读（按可见性过滤），co-creator+ 可写。
// 两条路由的鉴权都在 news.js 内部：GET 匿名、POST 走 requireAuth + 角色判断。
app.route('/api', newsRoutes)

// 两个 Wiki 栏目（契约 §4.3）：biographies / events。
// 列表与**单条详情**都带可见性过滤，写路径走 guardOwnership。
app.route('/api', wikiRoutes)

// 讨论区：帖子 + 回复（契约 §4.5）。任意登录用户可写，所有人可读。
app.route('/api', postsRoutes)

// 反馈（契约 §4.6，W7）：co-creator+ 可提交；列表与标记**仅 admin**。
// 注意这条不能挂在 /api/admin 下 —— 提交者不是 admin，挂在那边会把写入口也锁死。
app.route('/api', feedbackRoutes)

// 内容可见性调整（契约 §4.7，W7）：PATCH /api/content/:type/:id/visibility。
// 同样不挂 /api/admin —— 路径形状由契约定死，权限在 content.js 内部 requireAdmin。
app.route('/api', contentRoutes)

// 管理端点：**整段挂载** /api/admin/*（Implementation.md W2「必做」）。
// admin.js 内部 `use('*', requireAdmin)`，将来在这里新增路由天然受保护，
// 不会因为某个新路由忘了加守卫而漏成越权入口。
app.route('/api/admin', adminRoutes)

// ---------------------------------------------------------------------------
// 错误处理
// ---------------------------------------------------------------------------

app.onError((err, c) => {
  console.error('[onError]', err)
  return fail(c, 500, 'INTERNAL_ERROR', 'Server error')
})

app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'Not found'))

export default app
