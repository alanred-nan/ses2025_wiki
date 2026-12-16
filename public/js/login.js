// ============================================================================
// public/js/login.js —— 登录页（契约 §3.2）
//
// 设计文档「二、登录窗口」：
//   - 回车直接提交（form 默认行为即可）
//   - 登录失败统一提示「用户名或密码错误」，不区分哪项错（防枚举，与后端一致）
//   - 成功后跳主页，导航刷新为已登录态
// ============================================================================

import { request, saveNicknameCache, saveToken } from './api.js'
import { renderNav, toast } from './ui.js'

renderNav()

const form = document.getElementById('login-form')
const usernameInput = document.getElementById('username')
const passwordInput = document.getElementById('password')
const usernameError = document.getElementById('username-error')
const passwordError = document.getElementById('password-error')
const submit = document.getElementById('submit')

// ?next=/news.html 之类的站内跳转；只接受以单个 / 开头的相对路径，防开放重定向
function nextTarget() {
  const raw = new URLSearchParams(location.search).get('next')
  if (raw && raw.startsWith('/') && !raw.startsWith('//')) return raw
  return '/'
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  usernameError.textContent = ''
  passwordError.textContent = ''
  usernameInput.setAttribute('aria-invalid', 'false')
  passwordInput.setAttribute('aria-invalid', 'false')

  const username = usernameInput.value.trim()
  const password = passwordInput.value

  let invalid = false
  if (!username) {
    usernameError.textContent = '请输入用户名'
    usernameInput.setAttribute('aria-invalid', 'true')
    invalid = true
  }
  if (!password) {
    passwordError.textContent = '请输入密码'
    passwordInput.setAttribute('aria-invalid', 'true')
    invalid = true
  }
  if (invalid) return

  submit.disabled = true
  submit.textContent = '登录中…'
  try {
    const data = await request('/api/login', {
      method: 'POST',
      auth: false,
      body: { username, password },
    })
    saveToken(data.token)
    // 昵称不进 JWT（会过时），登录响应里也没带；先清缓存，
    // 由 account 页或下一次 /api/me 结果写入，避免残留上一个账号的昵称。
    saveNicknameCache(null)
    toast('登录成功', 'ok')
    location.href = nextTarget()
  } catch (err) {
    // 401 一律同一句话 —— 契约要求不区分「用户名不存在」与「密码错」
    if (err.status === 401) {
      passwordError.textContent = '用户名或密码错误'
    } else {
      passwordError.textContent = err.message
    }
  } finally {
    submit.disabled = false
    submit.textContent = '登录'
  }
})
