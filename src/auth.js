// ============================================================================
// src/auth.js —— 密码哈希 / JWT 签发校验 / 鉴权中间件
//
// 依据：concept/detailed-W1.md §5、docs/api-contract.md §3
//
// 设计约束（Implementation.md §6.6「不引入新依赖」）：
//   - 除 hono 外零依赖，全部用 WebCrypto（Workers 与 Node 18+ 原生支持）。
//   - JWT 走 HS256 手写，约 60 行，避免 jsonwebtoken（Node 专用）在 Workers 上适配。
//   - JWT_SECRET 缺失时**立即报错**，绝不用默认字符串兜底（否则上线即漏洞）。
//
// 已知局限（记录在案，W8 收口，不在 W1 修）：
//   - JWT 里的 role 只是签发时快照，降权后旧 token 仍带旧角色；
//   - 无 refresh token、无登出黑名单、无 token_version。
//   因此**所有权限判断都必须回查 D1**，JWT 的 role 只用于日志与前端 UI 隐藏。
// ============================================================================

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 角色枚举，拼写与 schema.sql 的 CHECK 约束、契约 §1.1 逐字一致。 */
export const ROLES = Object.freeze(['admin', 'co-creator', 'read-only'])

/**
 * 角色等级（契约 §4.1.1）。用于「至少达到某级别」的判断，
 * 比逐个枚举比较更不容易写错。
 */
export const ROLE_LEVEL = Object.freeze({
  'read-only': 1,
  'co-creator': 2,
  admin: 3,
})

/** 注册默认角色（契约 §3.1：固定 read-only，忽略请求体里的 role）。 */
export const DEFAULT_ROLE = 'read-only'

/** PBKDF2 迭代次数。契约要求 ≥100k。 */
const PBKDF2_ITERATIONS = 100_000
const PBKDF2_HASH = 'SHA-256'
const SALT_BYTES = 16
const KEY_BITS = 256

/** JWT 有效期默认 24h，可由 env.JWT_EXPIRES_IN_SECONDS 覆盖（契约 §3.5）。 */
const DEFAULT_TOKEN_TTL_SECONDS = 86_400

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/**
 * 把任意值收窄为合法角色，未知值一律降级为 read-only（契约 §4.1.1）。
 *
 * 为什么不直接信任数据库的 CHECK：CHECK 只能拦住 INSERT/UPDATE，拦不住
 * 「用旧 schema 建的库」「手工 ATTACH 导入」「将来被 ALTER 掉的约束」等情况。
 * 权限判断上的「默认拒绝」比「默认放行」安全得多，所以代码层也兜底。
 *
 * @param {unknown} raw
 * @returns {'admin'|'co-creator'|'read-only'}
 */
export function normalizeRole(raw) {
  return typeof raw === 'string' && Object.hasOwn(ROLE_LEVEL, raw) ? raw : DEFAULT_ROLE
}

/** 角色是否达到指定等级。未登录（null/undefined）恒为 false。 */
export function hasRoleAtLeast(user, role) {
  if (!user) return false
  return (ROLE_LEVEL[normalizeRole(user.role)] ?? 0) >= (ROLE_LEVEL[role] ?? Infinity)
}

// ---------------------------------------------------------------------------
// 昵称与作者展示（契约 §3.3.1）
// ---------------------------------------------------------------------------

/** 昵称长度上限，与 DB 的 CHECK 一致。 */
export const NICKNAME_MAX = 20

/**
 * 邮箱 → 默认展示名（取 @ 前缀）。
 *
 * 为什么推导而不存：老用户全部有这个“默认昵称”，且用户以后设了真昵称
 * 就自然覆盖 —— 不需要一次性回填数据，也不会出现“改邮箱后昵称过时”。
 *
 * @param {string|undefined|null} email
 * @returns {string}
 */
export function defaultNicknameFrom(email) {
  const value = typeof email === 'string' ? email : ''
  const at = value.indexOf('@')
  return at > 0 ? value.slice(0, at) : value
}

/**
 * 计算对外展示名：有昵称用昵称，否则回退为邮箱前缀。
 *
 * @param {{nickname?: string|null, email?: string|null}} row
 * @returns {string}
 */
export function displayNameOf(row) {
  const nickname = typeof row?.nickname === 'string' ? row.nickname.trim() : ''
  return nickname.length > 0 ? nickname : defaultNicknameFrom(row?.email)
}

/**
 * 构造作者展示字段 —— **全站所有列表/详情都用这个，不要手写**。
 *
 * 核心是邮箱的可见性（契约 §3.3.1）：
 *   - 所有人：拿到 author_nickname
 *   - 仅 admin 与**作者本人**：额外拿到 author_email
 *
 * 邮箱曾是所有列表的默认字段，而讨论区匿名可读 —— 等于对公网公开同学邮箱。
 * 把判断集中在一个函数里，才不会出现“某个新端点忘了收窄”。
 *
 * @param {object} row 含 author_id / author_email / author_nickname 的行
 * @param {{id?:number, role?:string}|null|undefined} viewer 当前观看者（D1 回查）
 * @returns {{author_id:number, author_nickname:string, author_email?:string}}
 */
export function authorFieldsOf(row, viewer) {
  const out = {
    author_id: row.author_id,
    author_nickname: displayNameOf({ nickname: row.author_nickname, email: row.author_email }),
  }

  const isAdmin = viewer ? normalizeRole(viewer.role) === 'admin' : false
  const isSelf = viewer ? Number(viewer.id) === Number(row.author_id) : false
  if (isAdmin || isSelf) {
    out.author_email = row.author_email
  }

  return out
}

function bytesToBase64Url(bytes) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(
    str.length + ((4 - (str.length % 4)) % 4),
    '=',
  )
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** 常数时间比较字节串，防签名校验的时序侧信道。 */
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function base64UrlEncodeJson(obj) {
  return bytesToBase64Url(encoder.encode(JSON.stringify(obj)))
}

// ---------------------------------------------------------------------------
// JWT_SECRET
// ---------------------------------------------------------------------------

const secretCache = new Map()

/**
 * 取 JWT_SECRET 的 CryptoKey。
 * 缺失时直接 throw —— 让 Worker 启动/首个请求就失败，而不是用一个弱默认值跑起来。
 */
async function getSecretKey(env) {
  const secret = env?.JWT_SECRET
  if (!secret || typeof secret !== 'string' || secret.length < 16) {
    throw new Error(
      'JWT_SECRET 未配置或其长度 < 16。本地请写入 .dev.vars，生产用 `npx wrangler secret put JWT_SECRET`。',
    )
  }
  const cached = secretCache.get(secret)
  if (cached) return cached
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
  secretCache.set(secret, key)
  return key
}

function getTokenTtlSeconds(env) {
  const raw = Number(env?.JWT_EXPIRES_IN_SECONDS)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_TOKEN_TTL_SECONDS
}

// ---------------------------------------------------------------------------
// 密码哈希（PBKDF2-SHA256）
// 存储格式：pbkdf2$<iterations>$<salt_b64url>$<hash_b64url>
// 单列 password_hash 即可，便于日后换算法（解析第一段判断）。
// ---------------------------------------------------------------------------

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('hashPassword: password 必须是非空字符串')
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: PBKDF2_HASH },
    baseKey,
    KEY_BITS,
  )
  return [
    'pbkdf2',
    PBKDF2_ITERATIONS,
    bytesToBase64Url(salt),
    bytesToBase64Url(new Uint8Array(bits)),
  ].join('$')
}

/**
 * 校验密码。任何异常（格式错、算法不支持）都返回 false，绝不抛出到路由层 ——
 * 否则会因「密码哈希损坏」泄露账号存在性。
 */
export async function verifyPassword(password, stored) {
  try {
    if (typeof password !== 'string' || typeof stored !== 'string') return false
    const parts = stored.split('$')
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
    const iterations = Number(parts[1])
    if (!Number.isInteger(iterations) || iterations <= 0) return false
    const salt = base64UrlToBytes(parts[2])
    const expected = base64UrlToBytes(parts[3])
    const baseKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    )
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: PBKDF2_HASH },
      baseKey,
      expected.length * 8,
    )
    return timingSafeEqual(new Uint8Array(bits), expected)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// JWT（HS256）
// 载荷：{ sub, email, role, iat, exp }，sub 为用户 id（数字），见契约 §3.5。
// ---------------------------------------------------------------------------

export async function signJwt(payload, env) {
  const key = await getSecretKey(env)
  const now = Math.floor(Date.now() / 1000)
  const body = {
    sub: payload.sub,
    email: payload.email,
    role: payload.role,
    // tv = 签发时用户的 token_version（W8）。role 或密码变更时库里的值会 +1，
    // 旧 token 的 tv 对不上即作废（见 loadCurrentUser）。
    tv: Number.isInteger(payload.tv) ? payload.tv : 0,
    iat: now,
    exp: now + getTokenTtlSeconds(env),
  }
  const signingInput = `${base64UrlEncodeJson({ alg: 'HS256', typ: 'JWT' })}.${base64UrlEncodeJson(body)}`
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput))
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`
}

/**
 * 校验 JWT。任何不合法（结构、算法、签名、exp）一律返回 null，不抛错 ——
 * 由调用方的守卫决定回 401 还是放行到公开读接口。
 */
export async function verifyJwt(token, env) {
  try {
    if (typeof token !== 'string') return null
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [headerB64, payloadB64, sigB64] = parts

    const header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64)))
    if (!header || header.alg !== 'HS256') return null // 显式拒绝 none / RS256 等算法混淆

    const key = await getSecretKey(env)
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlToBytes(sigB64),
      encoder.encode(`${headerB64}.${payloadB64}`),
    )
    if (!ok) return null

    const payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64)))
    if (!payload || typeof payload !== 'object') return null
    if (!Number.isInteger(payload.sub)) return null
    if (typeof payload.exp !== 'number') return null
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null // 验 exp

    return payload
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 中间件
// ---------------------------------------------------------------------------

function extractBearer(headerValue) {
  if (typeof headerValue !== 'string') return null
  const m = /^Bearer\s+(\S+)$/i.exec(headerValue.trim())
  return m ? m[1] : null
}

/**
 * 全局解析 token（挂 `/api/*`），**解析失败不中断**。
 * 契约 §12 明确：必须是「失败不中断」，否则 W2 的公开读接口会被误拦。
 * 解析成功则 c.set('user', payload)，失败则 c.set('user', null)。
 */
export async function attachUser(c, next) {
  const token = extractBearer(c.req.header('Authorization'))
  c.set('user', token ? await verifyJwt(token, c.env) : null)
  await next()
}

/**
 * 从 D1 回查当前用户。**所有权限判断的唯一可信来源**（契约 §4.1.1）。
 *
 * token_version 校验（W8）：token 里的 tv 必须与库一致。
 *   - role 变更时库里的 token_version 会 +1 → 所有旧 token 立即失效，
 *     不必再等 24 小时过期。这补上了 W1 遗留的最大鉴权窗口。
 *   - 老 token（W8 之前签发的）没有 tv 字段 → 按 0 处理。
 *     库里初始值就是 0，所以**升级不会踢掉所有在线用户**；一旦某人被
 *     改过角色，他的旧 token 就失效了。
 *
 * 同时把数据库里可能存在的脏角色值经 normalizeRole 收窄，
 * 让下游拿到的 role 一定是三枚举之一。
 *
 * @returns {Promise<{id:number,email:string,role:string,created_at:string}|null>}
 */
export async function loadCurrentUser(c) {
  const payload = c.get('user')
  if (!payload) return null
  const row = await c.env.DB.prepare(
    'SELECT id, email, nickname, role, token_version, created_at FROM users WHERE id = ?',
  )
    .bind(payload.sub)
    .first()
  if (!row) return null

  // tv 不一致 → token 已被作废（角色被改过）。按「用户不存在」处理，
  // 统一返回 401，让前端清 token 引导重新登录。
  const tokenTv = Number.isInteger(payload.tv) ? payload.tv : 0
  if (Number(row.token_version ?? 0) !== tokenTv) return null

  return { ...row, role: normalizeRole(row.role) }
}

/**
 * W2 版 requireAuth：要求「有合法 token」**且**用户仍在库中。
 *
 * 用户被删除时返回 401 而非 404（不把内部状态暴露成资源语义，契约 §3.3）。
 * 回查结果缓存到 c.set('currentUser')，同一请求内不重复查库。
 */
export async function requireAuth(c, next) {
  if (!c.get('user')) return unauthorizedResponse(c)
  const user = await loadCurrentUser(c)
  if (!user) return unauthorizedResponse(c, 'User not found')
  c.set('currentUser', user)
  await next()
}

/**
 * requireAdmin：未登录 → 401；已登录但非 admin → 403（契约 §2.1）。
 *
 * 区分 401/403 是有意义的：前者告诉前端「清 token 去登录」，
 * 后者告诉前端「你登录了，但没这个权限」。
 */
export async function requireAdmin(c, next) {
  if (!c.get('user')) return unauthorizedResponse(c)
  const user = await loadCurrentUser(c)
  if (!user) return unauthorizedResponse(c, 'User not found')
  if (user.role !== 'admin') {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Admin access required' } }, 403)
  }
  c.set('currentUser', user)
  await next()
}

/** 统一的 401 响应（契约 §2 的错误形状）。 */
export function unauthorizedResponse(c, message = 'Unauthorized') {
  return c.json({ error: { code: 'UNAUTHORIZED', message } }, 401)
}
