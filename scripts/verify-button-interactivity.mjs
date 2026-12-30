// ============================================================================
// scripts/verify-button-interactivity.mjs —— 非链接按钮可交互性回归（V1.1）
//
// 背景：线上「新闻等栏目非链接按钮无法交互（如新闻编辑键）」。
//   根因：news.js 引用了未导入的 toDatetimeLocal()，点「编辑」时抛
//   ReferenceError → 事件回调中断 → 按钮看起来毫无反应。
//   链接式按钮（<a href>）走导航、不经过回调，所以「只有非链接按钮坏」，
//   成了这个 bug 最迷惑的特征。
//
// 本脚本覆盖两层：
//   A. 静态层：扫 public/js/*.js，找出「调用了但既没导入也没声明」的函数名
//      —— 这正是本次事故的形态（漏导入 → ReferenceError）。
//   B. 动态层：jsdom 加载每个页面，点遍所有 button，捕获任何运行时错误；
//      并专项验证「新闻页编辑按钮点下去要渲染出表单」。
//
// 运行：node scripts/verify-button-interactivity.mjs（无需 dev server）
// ============================================================================

import { JSDOM, VirtualConsole } from 'jsdom'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const JS_DIR = join(ROOT, 'public', 'js')

let pass = 0
let fail = 0
const ok = (m) => { pass++; console.log(`  ✅ ${m}`) }
const bad = (m, extra = '') => { fail++; console.log(`  ❌ ${m}${extra ? ' — ' + extra : ''}`) }

// ===========================================================================
// A. 静态层：未定义的函数引用
// ===========================================================================

console.log('=== A. 静态扫描：未定义的函数引用 ===')

const JS_FILES = readdirSync(JS_DIR).filter((f) => f.endsWith('.js'))

// 浏览器全局（不是我们定义的，不算缺失）
const BROWSER_GLOBALS = new Set([
  'document','window','localStorage','sessionStorage','location','history','navigator',
  'fetch','confirm','alert','prompt','console','setTimeout','clearTimeout','setInterval',
  'clearInterval','requestAnimationFrame','cancelAnimationFrame','queueMicrotask','URL',
  'URLSearchParams','TextDecoder','TextEncoder','atob','btoa','Date','Math','JSON','Intl',
  'Promise','Proxy','Reflect','Number','String','Boolean','Array','Object','Map','Set',
  'WeakMap','RegExp','Error','TypeError','RangeError','SyntaxError','parseInt','parseFloat',
  'isNaN','isFinite','encodeURIComponent','decodeURIComponent','FormData','Blob','File',
  'AbortController','Headers','Request','Response','Event','CustomEvent','MutationObserver',
  'IntersectionObserver','DOMParser','XMLSerializer','Node','Element','HTMLElement','NodeList',
  'getComputedStyle','matchMedia','performance','crypto','structuredClone','globalThis',
  // 内置对象方法
  'push','pop','shift','unshift','splice','slice','concat','join','forEach','map','filter',
  'reduce','find','findIndex','some','every','includes','indexOf','flat','flatMap','sort',
  'reverse','at','fill','keys','values','entries','from','of','isArray','charAt','charCodeAt',
  'endsWith','startsWith','lastIndexOf','localeCompare','match','matchAll','normalize','padEnd',
  'padStart','repeat','replace','replaceAll','search','split','substring','substr','toLowerCase',
  'toUpperCase','trim','trimStart','trimEnd','toString','valueOf','toFixed','toPrecision',
  'getTime','getFullYear','getMonth','getDate','getDay','getHours','getMinutes','getSeconds',
  'getMilliseconds','getTimezoneOffset','toISOString','toJSON','assign','freeze','seal',
  'stringify','parse','abs','ceil','floor','round','trunc','sign','sqrt','pow','min','max',
  'random','log','exp','sin','cos','tan','atan','atan2','hypot','PI','E','then','catch',
  'finally','all','allSettled','race','any','resolve','reject','getElementById','querySelector',
  'querySelectorAll','createElement','createTextNode','append','appendChild','prepend',
  'replaceChildren','replaceWith','remove','removeChild','insertBefore','addEventListener',
  'removeEventListener','dispatchEvent','setAttribute','getAttribute','removeAttribute',
  'hasAttribute','toggleAttribute','focus','blur','click','select','setSelectionRange',
  'scrollTo','scrollIntoView','contains','closest','matches','cloneNode','getBoundingClientRect',
  'showModal','close','trimEnd','charCodeAt',
])

const KEYWORDS = new Set([
  'if','for','while','switch','catch','return','typeof','function','await','of','in','new',
  'do','else','try','throw','delete','void','case','super','require','import','export','class',
  'extends','yield','async','this','instanceof','default','constructor',
])

/**
 * 去掉注释与字符串字面量，避免把注释里的词当成代码。
 *
 * 只按「行首」判定注释（// 或 /* 出现在行首且整行以它开头），
 * 不用正则通吃全文件 —— 否则路径里的 '/api/admin/*' 会被误当成块注释起点，
 * 把后面的 import 整段吃掉（这坑踩过）。
 */
function stripCode(src) {
  const out = []
  let inBlock = false
  for (const line of src.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false
      out.push(' ')
      continue
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlock = true
      out.push(' ')
      continue
    }
    if (trimmed.startsWith('//')) {
      out.push(' ')
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

/**
 * 收集一个文件里**本文件内可见**的名字：import 的 + 任意作用域声明的。
 * ⚠️ 必须按文件独立收集：跨文件合并会掩盖「A 导出、但 B 没导入」的漏导入 ——
 *    那正是本次事故的形态（news.js 用了 ui.js 的 toDatetimeLocal 却没 import）。
 */
function collectNames(src) {
  const names = new Set()
  const code = stripCode(src)

  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop()
      if (n) names.add(n)
    }
  }
  for (const m of code.matchAll(/import\s+(\w+)\s+from/g)) names.add(m[1])
  for (const m of code.matchAll(/import\s+\*\s*as\s+(\w+)\s+from/g)) names.add(m[1])

  // 任意作用域的声明
  for (const m of code.matchAll(/(?:^|[;{}\s])(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/g)) names.add(m[1])
  for (const m of code.matchAll(/(?:^|[;{}\s])(?:export\s+)?(?:const|let|var)\s+([\w$]+)/g)) names.add(m[1])
  for (const m of code.matchAll(/(?:^|[;{}\s])(?:export\s+)?class\s+([\w$]+)/g)) names.add(m[1])

  // 函数形参
  for (const m of code.matchAll(/(?:function\s*\*?\s*[\w$]*\s*|\)\s*=>\s*|\bcatch\s*)\(([^)]*)\)/g)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/[=:.]/)[0].trim().replace(/^\.\.\./, '')
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n)
    }
  }
  for (const m of code.matchAll(/(?:^|[;{}\s(,])([A-Za-z_$][\w$]*)\s*=>/g)) names.add(m[1])
  for (const m of code.matchAll(/function\s+([\w$]+)\s*\(/g)) names.add(m[1])

  // 解构声明
  for (const m of code.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/[:=]/)[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n)
    }
  }
  for (const m of code.matchAll(/(?:const|let|var)\s*\[([^\]]*)\]\s*=/g)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/[:=]/)[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n)
    }
  }
  return names
}

for (const file of JS_FILES) {
  const src = readFileSync(join(JS_DIR, file), 'utf8')
  const local = collectNames(src)
  const code = stripCode(src)

  const used = new Set()
  for (const m of code.matchAll(/(?<![\w$.])([a-zA-Z_$][\w$]*)\s*\(/g)) used.add(m[1])

  const missing = [...used].filter(
    (n) => !local.has(n) && !BROWSER_GLOBALS.has(n) && !KEYWORDS.has(n),
  )
  if (missing.length === 0) ok(`${file}：无未定义函数引用`)
  else bad(`${file}：存在未定义函数引用`, missing.join(', '))
}

// ===========================================================================
// B. 动态层：jsdom 点遍所有按钮
// ===========================================================================

console.log('\n=== B. 动态层：逐页点击所有按钮 ===')

const PAGES = [
  { file: 'index.html', js: 'home.js', route: '/' },
  { file: 'news.html', js: 'news.js', route: '/news' },
  { file: 'biographies.html', js: 'wiki.js', route: '/biographies' },
  { file: 'events.html', js: 'wiki.js', route: '/events' },
  { file: 'discussions.html', js: 'discussions.js', route: '/discussions' },
  { file: 'feedback.html', js: 'feedback.js', route: '/feedback' },
  { file: 'admin.html', js: 'admin.js', route: '/admin' },
  { file: 'account.html', js: 'account.js', route: '/account' },
]

const NOW = new Date().toISOString()

/** 造一条 admin 的 JWT 载荷（前端只解载荷做 UI 显隐，服务端另行鉴权）。 */
function adminToken() {
  const payload = {
    sub: 1,
    username: 'admin',
    role: 'admin',
    exp: Math.floor(Date.now() / 1000) + 9999,
  }
  return `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`
}

function mockFetch(url, init) {
  const path = String(url)
  const body = init?.body ? JSON.parse(init.body) : null
  const okResp = (x) => ({ ok: true, status: 200, json: async () => x })

  if (path.startsWith('/api/news')) {
    if (init?.method === 'POST' || init?.method === 'PUT') {
      return okResp({ news: { id: 1, author_id: 1, author_nickname: 'a', ...body } })
    }
    return okResp({
      news: [
        {
          id: 5,
          author_id: 1,
          author_nickname: 'a',
          time: NOW,
          time_mode: 'exact',
          time_label: '2019',
          content: '测试新闻',
          visibility: 'public',
          location: null,
          range_end: null,
        },
      ],
    })
  }
  if (path.startsWith('/api/biographies') || path.startsWith('/api/events')) {
    const isBio = path.includes('biographies')
    const doc = {
      id: 7,
      author_id: 1,
      author_nickname: 'a',
      title: '测试',
      content: '正文',
      visibility: 'public',
      created_at: NOW,
      updated_at: NOW,
    }
    return okResp({
      [isBio ? 'biographies' : 'events']: [doc],
      biography: doc,
      event: doc,
    })
  }
  if (path.startsWith('/api/posts')) {
    return okResp({
      posts: [],
      replies: [],
      total: 0,
      quota: { limit: 3, remaining: 3, used: 0, unlimited: false, reset_at: NOW },
    })
  }
  if (path.startsWith('/api/admin/users')) {
    return okResp({
      users: [{ id: 1, username: 'admin', role: 'admin', created_at: NOW }],
      total: 1,
    })
  }
  if (path.startsWith('/api/me')) {
    return okResp({ user: { id: 1, username: 'admin', role: 'admin', nickname: 'admin' } })
  }
  if (path.startsWith('/api/feedback')) return okResp({ feedbacks: [], total: 0 })
  return okResp({})
}

/** 跑一个页面，返回收集到的错误。 */
async function runPage(page) {
  const html = readFileSync(join(ROOT, 'public', page.file), 'utf8')
  const errors = []

  const vc = new VirtualConsole()
  vc.on('jsdomError', (e) => {
    const msg = String(e?.stack || e?.message || e)
    // jsdom 不实现页面跳转，这不是被测代码的问题
    if (msg.includes('Not implemented: navigation')) return
    errors.push(msg)
  })
  vc.on('error', (...args) => errors.push('console.error: ' + args.join(' ')))

  const dom = new JSDOM(html, {
    url: `http://localhost${page.route}`,
    virtualConsole: vc,
    runScripts: 'outside-only',
  })
  const { window } = dom

  globalThis.window = window
  globalThis.document = window.document
  globalThis.location = window.location
  globalThis.localStorage = window.localStorage
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary')
  globalThis.confirm = () => true
  globalThis.alert = () => {}
  globalThis.fetch = mockFetch

  window.localStorage.setItem('token', adminToken())
  window.confirm = () => true
  window.alert = () => {}

  const onRejection = (e) => errors.push('unhandledRejection: ' + (e?.stack || e))
  process.on('unhandledRejection', onRejection)

  try {
    const jsPath = join(JS_DIR, page.js)
    await import(`file://${jsPath}?t=${Date.now()}${Math.random()}`)
  } catch (e) {
    errors.push('模块加载失败: ' + (e?.stack || e))
  }
  await new Promise((r) => setTimeout(r, 250))

  const buttons = [...window.document.querySelectorAll('button')]
  let i = 0
  for (const b of buttons) {
    const label = (b.textContent || '').trim().slice(0, 16)
    try {
      b.click()
    } catch (e) {
      errors.push(`按钮#${i}「${label}」抛错: ${e?.stack || e}`)
    }
    await new Promise((r) => setTimeout(r, 60))
    i++
  }

  process.off('unhandledRejection', onRejection)
  window.close()
  return { buttons: buttons.length, errors }
}

for (const page of PAGES) {
  const { buttons, errors } = await runPage(page)
  if (errors.length === 0) ok(`${page.file}：${buttons} 个按钮全部无运行时错误`)
  else bad(`${page.file}：${errors.length} 个运行时错误`, errors[0].split('\n')[0])
}

// ===========================================================================
// C. 专项：新闻页「编辑」必须渲染出表单
// ===========================================================================

console.log('\n=== C. 专项：新闻页「编辑」按钮 ===')

{
  const html = readFileSync(join(ROOT, 'public', 'news.html'), 'utf8')
  const dom = new JSDOM(html, { url: 'http://localhost/news' })
  const { window } = dom
  globalThis.window = window
  globalThis.document = window.document
  globalThis.location = window.location
  globalThis.localStorage = window.localStorage
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary')
  globalThis.confirm = () => true
  globalThis.fetch = mockFetch
  window.localStorage.setItem('token', adminToken())

  await import(`file://${join(JS_DIR, 'news.js')}?t=${Date.now()}${Math.random()}`)
  await new Promise((r) => setTimeout(r, 250))

  const editBtn = [...window.document.querySelectorAll('#news-list button')].find(
    (b) => b.textContent.trim() === '编辑',
  )
  if (!editBtn) {
    bad('新闻页存在「编辑」按钮', '未找到按钮')
  } else {
    ok('新闻页存在「编辑」按钮')
    let thrown = null
    try {
      editBtn.click()
    } catch (e) {
      thrown = e
    }
    if (thrown) bad('点击「编辑」不抛错', String(thrown?.message))
    else ok('点击「编辑」不抛错')

    await new Promise((r) => setTimeout(r, 120))
    const form = window.document.querySelector('#news-list form')
    if (form) ok('点击「编辑」后渲染出编辑表单')
    else bad('点击「编辑」后渲染出编辑表单', '未找到 form')

    const textarea = form?.querySelector('textarea')
    if (textarea) ok('编辑表单含内容输入框')
    else bad('编辑表单含内容输入框', '未找到 textarea')
  }
  window.close()
}

// ===========================================================================

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`)
process.exit(fail === 0 ? 0 : 1)
