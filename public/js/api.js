// ============================================================================
// public/js/api.js —— 前端唯一的 fetch 封装（契约 §6）
//
// 约定：
//   - 所有请求走同域相对路径 /api/...，不配 CORS（wrangler.toml ASSETS 绑定）
//   - 失败统一 throw { status, code, message }
//   - 401 自动 clearToken()（token 已失效就别再拿它打后续请求）
//   - token 存 localStorage.token，**绝不放进 URL**（契约 §6 末条）
//
// ⚠️ getUser() 只解析 JWT 载荷，仅供纯 UI 隐藏按钮用。
//    真正的访问控制永远在服务端（Structure.md §8.3）。
// ============================================================================

const TOKEN_KEY = 'token'

// ---------------------------------------------------------------------------
// token 存取
// ---------------------------------------------------------------------------

export function saveToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // 隐私模式 / 存储被禁：降级为仅当前页面有效
  }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 忽略 */
  }
}

// ---------------------------------------------------------------------------
// JWT 载荷解析（仅 UI 用，不验签 —— 浏览器也不掌握密钥）
// ---------------------------------------------------------------------------

function decodeBase64Url(segment) {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  // JWT 载荷是 UTF-8 的 JSON，atob 只给 latin1，需转回 UTF-8
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

/**
 * 返回 { id, email, role } 或 null。
 * id 从 JWT 的 sub（数字）取出，与后端 /api/me 形状对齐。
 */
export function getUser() {
  const token = getToken()
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]))
    // 过期即视为无效，顺手清掉，避免 UI 显示「已登录」却处处 401
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
      clearToken()
      return null
    }
    return { id: payload.sub, email: payload.email, role: payload.role }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 请求
// ---------------------------------------------------------------------------

/**
 * @param {string} path  '/api/news' 这样的相对路径
 * @param {{method?:string, body?:any, auth?:boolean}} [opts]
 * @returns {Promise<any>} 解析后的 JSON
 * @throws {{status:number, code:string, message:string}}
 */
export async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  const init = { method, headers }

  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  if (auth) {
    const token = getToken()
    if (token) headers.authorization = `Bearer ${token}`
  }

  let res
  try {
    res = await fetch(path, init)
  } catch {
    throw { status: 0, code: 'NETWORK_ERROR', message: '网络错误，请检查连接' }
  }

  // 204 无正文
  if (res.status === 204) return null

  // 容错：非 JSON 响应（例如网关错误页）也要给出可用错误对象
  let data = null
  try {
    data = await res.json()
  } catch {
    data = null
  }

  if (!res.ok) {
    const err = data?.error ?? {}
    // 401：token 失效 —— 清掉，让调用方/守卫去引导重新登录
    if (res.status === 401) clearToken()
    throw {
      status: res.status,
      code: err.code ?? 'HTTP_ERROR',
      message: err.message ?? `请求失败（${res.status}）`,
      // 契约 §4.5.4：429 的响应体额外带 quota（今日额度），调用方需要它
      quota: data?.quota,
    }
  }

  return data
}

// ---------------------------------------------------------------------------
// 昵称缓存（契约 §3.3.1）
// ---------------------------------------------------------------------------

/**
 * JWT 里没有昵称（它是签发时的快照，且昵称可以随时改，塞进 token 会立刻过时）。
 * 所以昵称单独缓存在 localStorage，由 /api/me 的响应写入。
 *
 * 关键约定：**这里只用于 UI 展示**。真正的作者昵称一律来自接口响应里的
 * author_nickname，不要拿这份缓存去渲染别人的名字。
 */
const NICKNAME_KEY = 'nickname'

export function saveNicknameCache(nickname) {
  try {
    if (nickname) localStorage.setItem(NICKNAME_KEY, nickname)
    else localStorage.removeItem(NICKNAME_KEY)
  } catch {
    /* 隐私模式等：忽略 */
  }
}

/**
 * 当前用户应显示的昵称。
 * 缓存miss时回退为邮箱 @ 前缀 —— 与服务端 defaultNicknameFrom 同一口径。
 */
export function getDisplayName() {
  const user = getUser()
  if (!user) return ''
  try {
    const cached = localStorage.getItem(NICKNAME_KEY)
    if (cached) return cached
  } catch {
    /* 忽略 */
  }
  const email = String(user.email ?? '')
  const at = email.indexOf('@')
  return at > 0 ? email.slice(0, at) : email
}

/** 登出时清掉昵称缓存，避免下一个登录的人看到上一个人的名字。 */
export function clearNicknameCache() {
  try {
    localStorage.removeItem(NICKNAME_KEY)
  } catch {
    /* 忽略 */
  }
}
