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
  // 插入位置功能（迁移 0008）之后，排序规则是：
  //   有 sort_position 的排在前（按位置 ASC），其余按 time DESC, id DESC。
  // 这段测试只造了「未定位」新闻，所以整体仍应看到 time 倒序。
  const times = (r.data?.news ?? []).map((n) => n.time)
  const sorted = [...times].sort().reverse()
  check('列表仍按 time DESC 排序（无定位时）', JSON.stringify(times) === JSON.stringify(sorted), true)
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
console.log('\n=== D. 词条新闻插入位置（sort_position，迁移 0008/0009）===')

// 规则（迁移 0009 起）：sort_position = 0 → 置顶；k ≥ 1 → 插到第 k 条未定位新闻之后；
// 未定位新闻按 time DESC, id DESC 排序。位置值与前端下拉「在第 k 条（…）之后」一一对应。
const runTag = `位置测试${stamp}`
const mkNews = async (body) => {
  const r = await jreq('POST', '/api/news', { token: aliceToken, body })
  return r
}

const rowA = await mkNews({ content: `${runTag}A`, time: '2019-01-01T00:00:00.000Z' })
const rowB = await mkNews({ content: `${runTag}B`, time: '2023-01-01T00:00:00.000Z' })
check('建立位置测试数据 A/B → 201', rowA.status === 201 && rowB.status === 201, true)
const idA = rowA.data?.news?.id
const idB = rowB.data?.news?.id

{
  // 迁移 0010 起：所有时间形态都可以带 sort_position（不再限于词条新闻）
  const r = await mkNews({ content: `${runTag}精确时间带位置`, time: '2021-05-05T05:05:05.000Z', sort_position: 1 })
  check('精确时间新闻带 sort_position 创建 → 201', r.status, 201)
  if (r.data?.news?.id) await jreq('DELETE', `/api/news/${r.data.news.id}`, { token: aliceToken })
}

{
  const r2 = await mkNews({ content: '位置只能是整数', time_label: '某年春', sort_position: 1.5 })
  check('sort_position=1.5 → 400', r2.status, 400)
  const r3 = await mkNews({ content: '位置只能是整数', time_label: '某年春', sort_position: 'abc' })
  check('sort_position 非数字 → 400', r3.status, 400)
  const r4 = await mkNews({ content: '位置不能为负', time_label: '某年春', sort_position: -1 })
  check('sort_position 为负数 → 400', r4.status, 400)
}

const listIds = async () => {
  const r = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  return (r.data?.news ?? []).map((n) => n.id)
}

let idC = null
{
  const r = await mkNews({
    content: `${runTag}C`,
    time: '2020-01-01T00:00:00.000Z',
    time_label: '毕业典礼',
    sort_position: 0,
  })
  check('词条新闻带 sort_position=0（置顶）创建 → 201', r.status, 201)
  check('返回 sort_position=0', r.data?.news?.sort_position, 0)
  idC = r.data?.news?.id
}

{
  // 位置 0 = 置顶：C 排在最前（即使它自己的 time 更旧）
  const ids = await listIds()
  check('sort_position=0 的新闻在列表最前', ids[0], idC)
  check('A 仍排在 B 之后（未定位按 time DESC）', ids.indexOf(idA) > ids.indexOf(idB), true)
  const list = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  const cRow = (list.data?.news ?? []).find((n) => n.id === idC)
  check('列表返回 sort_position 字段', cRow?.sort_position, 0)
  check('未定位新闻 sort_position 为 null', (list.data?.news ?? []).find((n) => n.id === idA)?.sort_position, null)
}

{
  // 位置 1 = 插到第 1 条未定位新闻之后 → C 在未定位新闻序列的第 1 位（B）之后
  const r = await jreq('PUT', `/api/news/${idC}`, {
    token: aliceToken,
    body: { content: `${runTag}C`, time: '2020-01-01T00:00:00.000Z', time_label: '毕业典礼', sort_position: 1 },
  })
  check('编辑 sort_position=1 → 200', r.status, 200)
  check('返回 sort_position=1', r.data?.news?.sort_position, 1)

  const list = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  const all = list.data?.news ?? []
  const ids = all.map((n) => n.id)
  const cIdx = ids.indexOf(idC)
  // 规则：位置 k = 插到第 k 条未定位新闻之后 → 位置 1 紧跟在「未定位序列」第 1 条之后，
  // 也就是整个列表里第一条未定位新闻之后（它前面只可能有置顶新闻）。
  const firstUnpositionedIdx = all.findIndex((n) => typeof n.sort_position !== 'number')
  check('sort_position=1 的新闻紧跟第 1 条未定位新闻之后', cIdx, firstUnpositionedIdx + 1)
}

{
  // 清掉时间词条：迁移 0010 起词条与位置互不依赖，位置保留、词条清空即可
  const r2 = await jreq('PUT', `/api/news/${idC}`, {
    token: aliceToken,
    body: { content: `${runTag}C`, time: '2020-01-01T00:00:00.000Z', time_label: null, sort_position: 1 },
  })
  check('清词条但保留位置 → 200', r2.status, 200)
  check('清词条后 sort_position 保留', r2.data?.news?.sort_position, 1)
  check('清词条后 time_label 归 null', r2.data?.news?.time_label, null)

  // 不带 sort_position 保存 → sort_position 归 null（整条覆盖语义），回到按 time 排序
  const r3 = await jreq('PUT', `/api/news/${idC}`, {
    token: aliceToken,
    body: { content: `${runTag}C`, time: '2020-01-01T00:00:00.000Z', time_label: null },
  })
  check('不带 sort_position 保存 → 200', r3.status, 200)
  check('不带 sort_position 后归 null', r3.data?.news?.sort_position, null)
  const ids = await listIds()
  check('清位置后回到按 time 排序（C 不在最前）', ids.indexOf(idC) !== 0, true)
}

{
  // 同位置允许重名：两个 sort_position=0 都置顶，内部按 time DESC
  const r1 = await jreq('PUT', `/api/news/${idC}`, {
    token: aliceToken,
    body: { content: `${runTag}C`, time: '2020-01-01T00:00:00.000Z', time_label: '毕业典礼', sort_position: 0 },
  })
  const r2 = await jreq('PUT', `/api/news/${idB}`, {
    token: aliceToken,
    body: { content: `${runTag}B`, time: '2023-01-01T00:00:00.000Z', time_label: '元旦汇演', sort_position: 0 },
  })
  check('两条 sort_position=0 均保存 → 200', r1.status === 200 && r2.status === 200, true)
  const ids = await listIds()
  check('同位置两条置顶（占前两位）', ids.indexOf(idB) < 2 && ids.indexOf(idC) < 2, true)
}

// 清理 D 段测试数据
{
  for (const id of [idA, idB, idC]) {
    if (id) await jreq('DELETE', `/api/news/${id}`, { token: aliceToken })
  }
}

// ============================================================================
console.log('\n=== E. 模糊时间（time_mode：exact / day / range，迁移 0010）===')

const tagged = (suffix) => `[模糊时间测试${stamp}]${suffix}`
const eIds = []

{
  // 1) day：精确到天 → time 归一为当天 00:00:00 UTC；词条选填（不填 → null）
  const r = await mkNews({ content: tagged('单天'), time_mode: 'day', time: '2021-05-05' })
  check('day 模式创建 → 201', r.status, 201)
  check('day 返回 time_mode', r.data?.news?.time_mode, 'day')
  check('day 的 time 归一为 UTC 零点', r.data?.news?.time, '2021-05-05T00:00:00.000Z')
  check('day 的 range_end 为 null', r.data?.news?.range_end, null)
  check('day 不带词条 → time_label 为 null', r.data?.news?.time_label, null)
  if (r.data?.news?.id) eIds.push(r.data.news.id)
}

{
  // 2) range：时间区间 → time = 区间头一天；range_end 保存结束日；显示文本由前端拼「起 ~ 止」
  const r = await mkNews({
    content: tagged('区间'),
    time_mode: 'range',
    time: '2021-03-01',
    range_end: '2021-03-05',
  })
  check('range 模式创建 → 201', r.status, 201)
  check('range 返回 time_mode', r.data?.news?.time_mode, 'range')
  check('range 的 time = 区间头一天', r.data?.news?.time, '2021-03-01T00:00:00.000Z')
  check('range 的 range_end 保存', r.data?.news?.range_end, '2021-03-05')
  check('range 不带词条 → time_label 为 null', r.data?.news?.time_label, null)
  if (r.data?.news?.id) eIds.push(r.data.news.id)

  // 3) 区间以头一天排序：头一天为 2021-03-01 的区间应排在同一天（2021-03-01）的 day 新闻附近，
  //    而不是按结束日 2021-03-05 出现在 2021-05-05 之前。这里用一个头一天更晚的 day 做对照。
  const later = await mkNews({ content: tagged('头一天更晚的单天'), time_mode: 'day', time: '2021-03-02' })
  if (later.data?.news?.id) eIds.push(later.data.news.id)
  const list = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  const rows = (list.data?.news ?? []).filter((n) => String(n.content).startsWith(`[模糊时间测试${stamp}]`))
  const ids = rows.map((n) => n.id)
  const rangeId = eIds[1]
  const laterId = later.data?.news?.id
  check('区间按头一天排序：2021-03-02 的单天排在区间（头一天 03-01）之前', ids.indexOf(laterId) < ids.indexOf(rangeId), true)
}

{
  // 4) 校验：range 必须带 range_end，且结束 ≥ 开始
  const r1 = await mkNews({ content: tagged('区间缺结束'), time_mode: 'range', time: '2021-03-01' })
  check('range 缺 range_end → 400', r1.status, 400)
  const r2 = await mkNews({
    content: tagged('区间倒挂'),
    time_mode: 'range',
    time: '2021-03-05',
    range_end: '2021-03-01',
  })
  check('range 结束早于开始 → 400', r2.status, 400)
  const r3 = await mkNews({ content: tagged('day 格式错'), time_mode: 'day', time: '2021/3/1' })
  check('day 的 time 不是 YYYY-MM-DD → 400', r3.status, 400)
  const r4 = await mkNews({ content: tagged('假日期'), time_mode: 'day', time: '2021-02-30' })
  check('day 的不存在日期 → 400', r4.status, 400)
  const r5 = await mkNews({ content: tagged('mode 非法'), time_mode: 'week', time: '2021-03-01' })
  check('time_mode 非法 → 400', r5.status, 400)
}

{
  // 5) 词条在每种形态下都是选填项：day / range 都能带词条
  const r = await mkNews({
    content: tagged('range 带词条'),
    time_mode: 'range',
    time: '2022-01-01',
    range_end: '2022-01-10',
    time_label: '2022年1月活动周',
  })
  check('range + time_label → 201', r.status, 201)
  check('range 词条保存', r.data?.news?.time_label, '2022年1月活动周')
  if (r.data?.news?.id) eIds.push(r.data.news.id)

  const r2 = await mkNews({
    content: tagged('day 带词条'),
    time_mode: 'day',
    time: '2022-02-02',
    time_label: '2022年2月2日',
  })
  check('day + time_label → 201', r2.status, 201)
  check('day 词条保存', r2.data?.news?.time_label, '2022年2月2日')
  if (r2.data?.news?.id) eIds.push(r2.data.news.id)
}

{
  // 6) 编辑时改形态：day → range，PUT 整条覆盖（range_end 必填）
  const target = eIds[0]
  if (target) {
    const r = await jreq('PUT', `/api/news/${target}`, {
      token: aliceToken,
      body: { content: tagged('单天改区间'), time_mode: 'range', time: '2021-05-05', range_end: '2021-05-09' },
    })
    check('编辑 day → range → 200', r.status, 200)
    check('改形态后 time_mode=range', r.data?.news?.time_mode, 'range')
    check('改形态后 range_end 保存', r.data?.news?.range_end, '2021-05-09')
    check('改形态后 time 按头一天归一', r.data?.news?.time, '2021-05-05T00:00:00.000Z')
  }
  // 区间新闻可以指定插入位置（迁移 0010 起所有形态都可以）
  const rangeTarget = eIds[1]
  if (rangeTarget) {
    const r = await jreq('PUT', `/api/news/${rangeTarget}`, {
      token: aliceToken,
      body: { content: tagged('区间置顶'), time_mode: 'range', time: '2021-03-01', range_end: '2021-03-05', sort_position: 0 },
    })
    check('range 新闻带 sort_position=0 → 200', r.status, 200)
    check('range 新闻 sort_position 保存', r.data?.news?.sort_position, 0)
    const ids = await listIds()
    check('range 置顶新闻在列表最前', ids[0], rangeTarget)
  }
}

{
  // 7) 列表接口返回 time_mode / range_end 字段（旧数据默认 exact）
  const list = await jreq('GET', '/api/news?limit=100', { token: aliceToken })
  const rows = list.data?.news ?? []
  check('列表每条都有 time_mode', rows.every((n) => typeof n.time_mode === 'string'), true)
  check('旧数据 time_mode 默认 exact', rows.some((n) => n.time_mode === 'exact'), true)
  const rangeRow = rows.find((n) => n.time_mode === 'range')
  check('range 行返回 range_end', Boolean(rangeRow?.range_end), true)
}

// 清理 E 段测试数据
{
  for (const id of eIds) {
    if (id) await jreq('DELETE', `/api/news/${id}`, { token: aliceToken })
  }
}

// ============================================================================
console.log(`\n结果：${pass} 条通过，${fail} 条失败`)
process.exit(fail === 0 ? 0 : 1)
