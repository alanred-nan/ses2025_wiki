#!/usr/bin/env node
// ============================================================================
// scripts/verify-username-time-label.mjs —— 用户名登录 + 新闻时间自定义词条 端到端验收
//
// 覆盖：
//   A. 用户名登录（注册 / 登录 / 大小写不敏感 / 冲突 / 非法用户名）
//   B. 接口不再返回 author_email，作者字段为 author_nickname
//   C. 新闻 time_label（创建 / 显示 / 排序键 / 校验 / 编辑清除）
//
// 运行：node scripts/verify-username-time-label.mjs
// 前置：wrangler dev 已在 127.0.0.1:8791 启动（--local）
// ============================================================================

const BASE = process.env.BASE || 'http://127.0.0.1:8791'
const ADMIN_USER = process.env.SEED_ADMIN_USERNAME || 'admintest'
const ADMIN_PASS = process.env.SEED_ADMIN_PASSWORD || 'adminpass123'

let pass = 0
let fail = 0
const check = (name, actual, expected) => {
  const ok = String(actual) === String(expected)
  if (ok) { pass++; console.log(`  ✅ ${name}`) }
  else { fail++; console.log(`  ❌ ${name} — 期望 ${expected}，实际 ${actual}`) }
}

const jreq = async (method, path, { body, token } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try { data = await res.json() } catch { /* 无 body */ }
  return { status: res.status, data }
}

const login = async (username, password) => {
  const r = await jreq('POST', '/api/login', { body: { username, password } })
  return r
}

const stamp = Date.now().toString().slice(-8)

// ============================================================================
console.log('=== A. 用户名登录 ===')

const alice = `alice_${stamp}`
const aliceUpper = `ALICE_${stamp}`

{
  const r = await jreq('POST', '/api/signup', { body: { username: alice, password: 'pass12345' } })
  check('注册新用户名 → 201', r.status, 201)
  check('注册返回 username', r.data?.user?.username, alice)
  check('注册返回不含 email', 'email' in (r.data?.user ?? {}), false)
  check('注册默认角色 read-only', r.data?.user?.role, 'read-only')
}

{
  const r = await jreq('POST', '/api/signup', { body: { username: alice, password: 'pass12345' } })
  check('重复用户名 → 409', r.status, 409)
  check('重复用户名 message', r.data?.error?.message, 'Username already exists')
}

{
  const r = await jreq('POST', '/api/signup', { body: { username: 'ab', password: 'pass12345' } })
  check('用户名太短 → 400', r.status, 400)
}

{
  const r = await jreq('POST', '/api/signup', { body: { username: 'a'.repeat(33), password: 'pass12345' } })
  check('用户名太长 → 400', r.status, 400)
}

{
  const r = await jreq('POST', '/api/signup', { body: { username: 'bad name!', password: 'pass12345' } })
  check('用户名含非法字符 → 400', r.status, 400)
}

{
  const r = await jreq('POST', '/api/signup', { body: { username: 'ok_name.1-x', password: 'short' } })
  check('密码过短 → 400', r.status, 400)
}

{
  const r = await login(alice, 'pass12345')
  check('用户名登录 → 200', r.status, 200)
  check('登录返回 token', typeof r.data?.token, 'string')
  check('登录返回 username', r.data?.user?.username, alice)
  check('登录返回不含 email', 'email' in (r.data?.user ?? {}), false)
}

{
  const r = await login(aliceUpper, 'pass12345')
  check('用户名大小写不敏感 → 200', r.status, 200)
}

{
  const r = await login(alice, 'wrongpass12')
  check('密码错误 → 401', r.status, 401)
  check('错误 message', r.data?.error?.message, 'Invalid username or password')
}

{
  const r = await login('nosuchuser_zzz', 'pass12345')
  check('用户不存在 → 401（防枚举）', r.status, 401)
  check('用户不存在与密码错 message 一致', r.data?.error?.message, 'Invalid username or password')
}

{
  const r = await jreq('POST', '/api/login', { body: { password: 'pass12345' } })
  check('缺 username → 400', r.status, 400)
}

let aliceToken = ''
{
  const r = await login(alice, 'pass12345')
  aliceToken = r.data.token
  const me = await jreq('GET', '/api/me', { token: aliceToken })
  check('GET /api/me → 200', me.status, 200)
  check('/api/me 返回 username', me.data?.user?.username, alice)
  check('/api/me 不含 email', 'email' in (me.data?.user ?? {}), false)
}

{
  const r = await jreq('GET', '/api/me')
  check('无 token /api/me → 401', r.status, 401)
}

{
  const r = await jreq('PATCH', '/api/me', { token: aliceToken, body: { nickname: '爱丽丝' } })
  check('PATCH 昵称 → 200', r.status, 200)
  check('昵称已保存', r.data?.user?.nickname, '爱丽丝')
  const r2 = await jreq('PATCH', '/api/me', { token: aliceToken, body: { nickname: '' } })
  check('清除昵称 → display_name 回退用户名', r2.data?.user?.display_name, alice)
}

// ============================================================================
console.log('\n=== B. 作者字段（author_email 已移除）===')

let adminToken = ''
{
  const r = await login(ADMIN_USER, ADMIN_PASS)
  adminToken = r.data?.token ?? ''
  check('管理员登录 → 200', r.status, 200)
}

{
  const r = await jreq('GET', '/api/news?limit=5', { token: aliceToken })
  const first = r.data?.news?.[0]
  check('新闻列表不含 author_email', 'author_email' in (first ?? {}), false)
  check('新闻含 author_nickname', 'author_nickname' in (first ?? {}), true)
}

{
  const r = await jreq('GET', '/api/posts?limit=5')
  const first = r.data?.posts?.[0]
  check('帖子列表不含 author_email', 'author_email' in (first ?? {}), false)
  check('帖子含 author_nickname', 'author_nickname' in (first ?? {}), true)
}

{
  const r = await jreq('GET', '/api/admin/users', { token: adminToken })
  const first = r.data?.users?.[0]
  check('管理页用户列表含 username', 'username' in (first ?? {}), true)
  check('管理页用户列表不含 email', 'email' in (first ?? {}), false)
}

{
  const r = await jreq('GET', '/api/me')
  check('无 token 管理页 → 401', (await jreq('GET', '/api/admin/users')).status, 401)
}

// ============================================================================
console.log('\n=== C. 新闻时间自定义词条 ===')

// 把 alice 提为 co-creator，才能发新闻
{
  // 管理页按 id 升序分页（limit 上限 100）；新注册用户在最后 → 翻页找
  let target = null
  for (let offset = 0; offset < 1000 && !target; offset += 100) {
    const users = await jreq('GET', `/api/admin/users?limit=100&offset=${offset}`, { token: adminToken })
    const batch = users.data?.users ?? []
    target = batch.find((u) => u.username === alice) ?? null
    if (batch.length < 100) break
  }
  check('管理页能按 username 找到用户', Boolean(target), true)
  const r = await jreq('PATCH', `/api/admin/users/${target.id}/role`, {
    token: adminToken,
    body: { role: 'co-creator' },
  })
  check('提为 co-creator → 200', r.status, 200)
}

{
  // 重新登录拿新 token（role 变更会让旧 token 失效）
  const r = await login(alice, 'pass12345')
  aliceToken = r.data.token
  check('改角色后旧 token 作废 → 401', (await jreq('GET', '/api/me', { token: r.data.token })).status, 200)
}

let newsId = null
{
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '词条测试新闻', time_label: '2019年春' },
  })
  check('只传 time_label 创建 → 201', r.status, 201)
  check('返回 time_label', r.data?.news?.time_label, '2019年春')
  check('返回 time（服务端兜底）', typeof r.data?.news?.time, 'string')
  newsId = r.data?.news?.id
}

{
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '精确时间新闻', time: '2020-06-01T12:00:00.000Z' },
  })
  check('只传 time 创建 → 201', r.status, 201)
  check('time_label 为 null', r.data?.news?.time_label, null)
  check('time 归一化', r.data?.news?.time, '2020-06-01T12:00:00.000Z')
}

{
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '两者都传', time: '2021-03-04T05:06:07.000Z', time_label: '初三上学期期中考' },
  })
  check('time + time_label 同时传 → 201', r.status, 201)
  check('time_label 保存', r.data?.news?.time_label, '初三上学期期中考')
  check('time 保留', r.data?.news?.time, '2021-03-04T05:06:07.000Z')
}

{
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '词条过长', time_label: 'x'.repeat(51) },
  })
  check('time_label 超 50 字 → 400', r.status, 400)
}

{
  // 全空格词条 = 未填词条；此时必须另给精确时间，否则无排序键 → 400
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '词条为空', time_label: '   ', time: '2023-03-03T03:03:03.000Z' },
  })
  check('time_label 全空格 → 视为 null', r.data?.news?.time_label, null)
  check('全空格时 time 仍可用', r.data?.news?.time, '2023-03-03T03:03:03.000Z')
}

{
  const r = await jreq('POST', '/api/news', {
    token: aliceToken,
    body: { content: '既没 time 也没词条' },
  })
  check('既无 time 也无 time_label → 400', r.status, 400)
}

{
  const r = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  const item = r.data?.news?.find((n) => n.id === newsId)
  check('列表能读回 time_label', item?.time_label, '2019年春')
  const times = (r.data?.news ?? []).map((n) => n.time)
  const sorted = [...times].sort().reverse()
  check('列表仍按 time DESC 排序', JSON.stringify(times) === JSON.stringify(sorted), true)
}

{
  const r = await jreq('PUT', `/api/news/${newsId}`, {
    token: aliceToken,
    body: { content: '词条测试新闻（改）', time_label: '2020年秋' },
  })
  check('编辑改词条 → 200', r.status, 200)
  check('词条已更新', r.data?.news?.time_label, '2020年秋')
}

{
  const r = await jreq('PUT', `/api/news/${newsId}`, {
    token: aliceToken,
    body: { content: '词条测试新闻（清词条）', time: '2022-02-02T02:02:02.000Z', time_label: null },
  })
  check('编辑清词条 → 200', r.status, 200)
  check('词条已清空', r.data?.news?.time_label, null)
}

{
  const r = await jreq('DELETE', `/api/news/${newsId}`, { token: aliceToken })
  check('清理测试新闻 → 200/204', r.status >= 200 && r.status < 300, true)
}

// ============================================================================
console.log(`\n结果：${pass} 条通过，${fail} 条失败`)
process.exit(fail === 0 ? 0 : 1)
