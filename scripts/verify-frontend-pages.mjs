// ============================================================================
// scripts/verify-frontend-pages.mjs —— 前端页面冒烟（用户名改造的静态面）
//
// 覆盖：
//   - 登录页 / 注册页：输入框是 username，不是 email
//   - 账号页：不再提「邮箱前缀」
//   - 登录/注册页可正常加载
//
// 运行：node scripts/verify-frontend-pages.mjs（需 dev 在 8791）
// ============================================================================

const BASE = process.env.BASE || 'http://127.0.0.1:8791'

let pass = 0
let fail = 0
const check = (name, actual, expected) => {
  const ok = String(actual) === String(expected)
  if (ok) { pass++; console.log(`  ✅ ${name}`) }
  else { fail++; console.log(`  ❌ ${name} — 期望 ${expected}，实际 ${actual}`) }
}

const get = async (path) => {
  const res = await fetch(`${BASE}${path}`)
  return { status: res.status, html: await res.text() }
}

console.log('=== 登录 / 注册页 ===')

{
  const r = await get('/login')
  check('GET /login → 200', r.status, 200)
  check('含 username 输入框', r.html.includes('id="username"'), true)
  check('不含 email 输入框', r.html.includes('id="email"'), false)
  check('标签文案是「用户名」', r.html.includes('用户名'), true)
}

{
  const r = await get('/signup')
  check('GET /signup → 200', r.status, 200)
  check('含 username 输入框', r.html.includes('id="username"'), true)
  check('不含 email 输入框', r.html.includes('id="email"'), false)
  check('错误容器是 username-error', r.html.includes('id="username-error"'), true)
}

{
  const r = await get('/account')
  check('GET /account → 200', r.status, 200)
  check('不再提「邮箱前缀」', r.html.includes('邮箱前缀'), false)
  check('说明回退为用户名', r.html.includes('留空则用用户名'), true)
}

console.log('\n=== 静态脚本 ===')
for (const p of ['/js/login.js', '/js/signup.js', '/js/news.js', '/js/home.js', '/js/api.js', '/js/account.js']) {
  const r = await get(p)
  check(`GET ${p} → 200`, r.status, 200)
}

{
  const r = await get('/js/login.js')
  check('login.js 用 username 字段', r.html.includes('username'), true)
  check('login.js 不含 email 字段', r.html.includes('email'), false)
}

{
  const r = await get('/js/signup.js')
  check('signup.js 用 username 字段', r.html.includes('username'), true)
  check('signup.js 不含 email 字段', r.html.includes('email'), false)
}

{
  const r = await get('/js/news.js')
  check('news.js 有时间方式下拉', r.html.includes('时间方式'), true)
  check('news.js 有时间词条输入框', r.html.includes('时间词条'), true)
  check('news.js 提交 time_label', r.html.includes('time_label'), true)
}

console.log(`\n结果：${pass} 条通过，${fail} 条失败`)
process.exit(fail === 0 ? 0 : 1)
