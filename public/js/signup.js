// ============================================================================
// public/js/signup.js —— 注册页（契约 §3.1）
//
// 关键约定：注册接口**不返回 token**，注册成功需再登录一步。
// 请求体里**不带 role**（后端也会忽略，防自我提权）。
// ============================================================================

import { request } from './api.js'
import { renderNav, toast } from './ui.js'

renderNav()

const form = document.getElementById('signup-form')
const usernameInput = document.getElementById('username')
const passwordInput = document.getElementById('password')
const usernameError = document.getElementById('username-error')
const passwordError = document.getElementById('password-error')
const submit = document.getElementById('submit')

// 与后端 normalizeUsername 同口径：3~32 位，字母/数字/下划线/连字符/点（含中文）
const USERNAME_RE = /^[\p{L}\p{N}_.-]+$/u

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
  } else if (username.length < 3 || username.length > 32 || !USERNAME_RE.test(username)) {
    usernameError.textContent = '用户名需为 3~32 位，只能用字母、数字、下划线、连字符和点'
    usernameInput.setAttribute('aria-invalid', 'true')
    invalid = true
  }
  if (!password || password.length < 8) {
    passwordError.textContent = '密码至少 8 位'
    passwordInput.setAttribute('aria-invalid', 'true')
    invalid = true
  }
  if (invalid) return

  submit.disabled = true
  submit.textContent = '提交中…'
  try {
    await request('/api/signup', {
      method: 'POST',
      auth: false,
      body: { username, password },
    })
    toast('注册成功，请登录', 'ok')
    location.href = '/login'
  } catch (err) {
    if (err.status === 409) {
      usernameError.textContent = '该用户名已被占用'
      usernameInput.setAttribute('aria-invalid', 'true')
    } else {
      toast(err.message, 'err')
    }
  } finally {
    submit.disabled = false
    submit.textContent = '注册'
  }
})
