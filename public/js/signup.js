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
const emailInput = document.getElementById('email')
const passwordInput = document.getElementById('password')
const emailError = document.getElementById('email-error')
const passwordError = document.getElementById('password-error')
const submit = document.getElementById('submit')

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  emailError.textContent = ''
  passwordError.textContent = ''
  emailInput.setAttribute('aria-invalid', 'false')
  passwordInput.setAttribute('aria-invalid', 'false')

  const email = emailInput.value.trim()
  const password = passwordInput.value

  let invalid = false
  if (!email) {
    emailError.textContent = '请输入邮箱'
    emailInput.setAttribute('aria-invalid', 'true')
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
      body: { email, password },
    })
    toast('注册成功，请登录', 'ok')
    location.href = '/login'
  } catch (err) {
    if (err.status === 409) {
      emailError.textContent = '该邮箱已注册'
      emailInput.setAttribute('aria-invalid', 'true')
    } else {
      toast(err.message, 'err')
    }
  } finally {
    submit.disabled = false
    submit.textContent = '注册'
  }
})
