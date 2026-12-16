// ============================================================================
// scripts/verify-quota-ui.mjs —— 讨论区发布区渲染回归
//
// 背景：admin 改为「发帖不限」后，quota 变成 { limit: null, remaining: null,
//   unlimited: true }，而 JS 里 `null <= 0` 为 **true** ——
//   旧代码 `quota.remaining <= 0` 把管理员误判成「额度已用完」，
//   页面顶部显示「发帖不限」，按钮却是「今日额度已用完」且被禁用。
//
// 这个 bug 接口验收测不出来（POST 一直是 201），只在渲染层可见，
// 所以单独用 jsdom 覆盖。
//
// 运行：node scripts/verify-quota-ui.mjs（需 dev 在 8791）
// ============================================================================

import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
const BASE = 'http://127.0.0.1:8791'
const realFetch = globalThis.fetch
const html = readFileSync('public/discussions.html', 'utf8')
const login = async (u, p) => (await (await realFetch(`${BASE}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token

let pass = 0, fail = 0
const check = (m, e, a) => String(e) === String(a) ? (pass++, console.log('  ✅', m)) : (fail++, console.log(`  ❌ ${m} (期望 ${e}) 实际: ${a}`))

async function boot(token) {
  const dom = new JSDOM(html, { url: `${BASE}/discussions` })
  const { window } = dom
  globalThis.window = window; globalThis.document = window.document
  globalThis.location = window.location; globalThis.localStorage = window.localStorage
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary')
  globalThis.fetch = (p, i) => realFetch(p.startsWith('/') ? BASE + p : p, i)
  if (token) window.localStorage.setItem('token', token)
  await import(`../public/js/discussions.js?t=${Date.now()}${Math.random()}`)
  await new Promise((r) => setTimeout(r, 1500))
  return window.document
}

// 管理员用户名：优先用环境变量，其次用本地种子账号
const ADMIN_USER = process.env.SEED_ADMIN_USERNAME || 'admintest'
const ADMIN_PASS = process.env.SEED_ADMIN_PASSWORD || 'adminpass123'
const tAdmin = await login(ADMIN_USER, ADMIN_PASS)

console.log('=== 讨论区发布区渲染（admin 不限量）===')
const d = await boot(tAdmin)
const quotaText = d.getElementById('quota')?.textContent ?? ''
const submitBtn = d.getElementById('post-submit')
const textarea = d.getElementById('post-content')

console.log('  顶部配额文案:', JSON.stringify(quotaText))
check('顶部显示「发帖不限」', quotaText.includes('发帖不限'), true)
check('【核心】发布按钮未被禁用', submitBtn.disabled, false)
check('按钮文案是「发布」而非「额度已用完」', submitBtn.textContent, '发布')
check('输入框未被禁用', textarea.disabled, false)

// 回归对照：普通用户额度用尽时必须仍然禁用
const tag = Date.now()
const uName = `qu-${tag}`
await realFetch(`${BASE}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: uName, password: 'pass12345' }) })
const tu = await login(uName, 'pass12345')
for (let i = 1; i <= 3; i++) {
  await realFetch(`${BASE}/api/posts`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tu}` }, body: JSON.stringify({ content: `quota ui ${i}` }) })
}
console.log('\n=== 普通用户额度用尽 ===')
const d2 = await boot(tu)
const q2 = d2.getElementById('quota')?.textContent ?? ''
const b2 = d2.getElementById('post-submit')
console.log('  顶部配额文案:', JSON.stringify(q2))
check('顶部提示额度已用完', q2.includes('用完'), true)
check('发布按钮被禁用', b2.disabled, true)
check('按钮文案为「今日额度已用完」', b2.textContent, '今日额度已用完')

console.log(`\n=== 通过 ${pass}，失败 ${fail} ===`)
process.exit(fail === 0 ? 0 : 1)
