// ============================================================================
// public/js/ui.js —— 全站共用的小工具：导航、toast、安全文本、空状态
//
// 安全底线（Implementation.md W5 交叉 review 项）：
//   本文件**不提供**任何 innerHTML 写入用户数据的入口。
//   所有来自服务端的字符串一律经 text() 走 textContent。
// ============================================================================

import { clearNicknameCache, clearToken, getDisplayName, getUser } from './api.js'

// ---------------------------------------------------------------------------
// 运行时错误兜底（V1.1：非链接按钮「点了没反应」）
// ---------------------------------------------------------------------------
//
// 历史事故：news.js 引用了未导入的 toDatetimeLocal()，点「编辑」时抛
// ReferenceError，事件回调整个中断 —— 按钮看起来毫无反应，链接式按钮
// （<a href>）却一切正常，于是被误判成「非链接按钮坏了」。
//
// 两个防线：
//   1. guardHandler：单个回调抛错不再静默吞掉，而是弹 toast 报出原因。
//   2. 全局 error / unhandledrejection 监听：任何漏网的运行时错误
//      也会提示，而不是让页面静默死掉。
//
// 注意：这只是**可见性**兜底，不替代静态检查（scripts/verify-button-interactivity.mjs）。

/** 包一层：回调抛错时弹提示，并保留原始堆栈到控制台。 */
export function guardHandler(fn) {
  return function guarded(...args) {
    try {
      return fn.apply(this, args)
    } catch (err) {
      reportError(err, '操作失败')
      // 不再向上抛：抛出去只会让浏览器在控制台留痕，用户侧仍然「点了没反应」
    }
  }
}

/** 把异常变成用户可见的提示（同时打到控制台便于排查）。 */
export function reportError(err, prefix = '出错了') {
  const msg = err?.message ?? String(err ?? '未知错误')
  // eslint-disable-next-line no-console
  console.error(`[${prefix}]`, err)
  try {
    toast(`${prefix}：${msg}`, 'err')
  } catch {
    /* toast 宿主还没挂上时忽略 */
  }
}

let globalErrorHooked = false

/** 装上全局错误监听（幂等）。 */
export function installGlobalErrorReporter() {
  if (globalErrorHooked) return
  globalErrorHooked = true
  window.addEventListener('error', (e) => {
    reportError(e.error ?? e.message, '页面出错')
  })
  window.addEventListener('unhandledrejection', (e) => {
    reportError(e.reason, '页面出错')
  })
}

// ---------------------------------------------------------------------------
// 安全文本
// ---------------------------------------------------------------------------

/** 把任意值转成纯文本节点内容 —— 不使用 innerHTML，天然免疫 XSS。 */
export function text(value) {
  return value === null || value === undefined ? '' : String(value)
}

/**
 * 用 tag + 属性 + 子节点构造元素。所有文本自动走 textContent。
 * 之所以不用模板字符串 + innerHTML：W3 阶段新闻正文就是用户可控内容，
 * 一次疏忽就是存储型 XSS。构造式 API 从根上没有这条路径。
 *
 * @param {string} tag
 * @param {object} [attrs]   { class, href, ... }
 * @param {(Node|string)[]} [children]
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class') node.className = text(value)
    else if (key === 'text') node.textContent = text(value)
    // 事件处理器必须以函数形式 addEventListener
    // （直接 setAttribute('onclick', fn) 会把函数源码当字符串写进 HTML，点了没反应）
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), guardHandler(value))
    } else node.setAttribute(key, text(value))
  }
  for (const child of children) {
    // 允许传 null/undefined/false 作为占位（条件渲染时少写一次 filter）
    if (child === null || child === undefined || child === false) continue
    node.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

// ---------------------------------------------------------------------------
// 导航（契约 §6 / Frontend_page_design.md）
// ---------------------------------------------------------------------------

const NAV_ITEMS = [
  { href: '/', label: '主页' },
  { href: '/news', label: '新闻' },
  { href: '/biographies', label: '纪传' },
  { href: '/events', label: '编年' },
  { href: '/discussions', label: '讨论' },
  { href: '/feedback', label: '管理员反馈', loginOnly: true },
  // 仅 admin 可见；真正鉴权在服务端
  { href: '/admin', label: '管理', adminOnly: true },
  { href: '/account', label: '我的账号', loginOnly: true },
  { href: '/login', label: '登录', hideWhenLoggedIn: true },
]

let authWatcherBound = false

/**
 * 渲染顶部导航。登录态以「有 token」为准；真伪由服务端判定。
 * 当前页高亮用橙色 3px 下划线（设计文档「导航栏」）。
 */
export function renderNav() {
  const host = document.getElementById('nav')
  if (!host) return

  // 全局错误监听（每个页面都调 renderNav，所以装一次就够）
  installGlobalErrorReporter()

  // 首次渲染时挂一次全局监听（跨标签登出 / bfcache 返回）
  if (!authWatcherBound) {
    authWatcherBound = true
    watchAuthChanges()
  }

  const user = getUser()
  const path = location.pathname === '/' ? '/' : location.pathname.replace(/\/$/, '')

  host.className = 'nav'
  const inner = el('div', { class: 'nav-inner' })

  for (const item of NAV_ITEMS) {
    if (item.loginOnly && !user) continue
    if (item.adminOnly && user?.role !== 'admin') continue
    if (item.hideWhenLoggedIn && user) continue
    const isActive = item.href === path
    inner.append(
      el('a', {
        class: `nav-link${isActive ? ' is-active' : ''}`,
        href: item.href,
        text: item.label,
      }),
    )
  }

  // 已登录：显示昵称 + 退出
  // 不显示用户名：导航在公共场合也可能被旁人看到。
  // getDisplayName() 读 getUser() 里缓存过的昵称，拿不到时回退为用户名。
  if (user) {
    const who = el('span', { class: 'nav-user', text: getDisplayName() })
    const out = el('button', {
      class: 'btn btn-ghost',
      type: 'button',
      text: '退出',
      onclick: () => {
        // 1. 先清 token（同步、可靠，不依赖导航是否成功）
        clearToken()
        clearNicknameCache()
        // 2. 再做整页跳转：确保所有内存中的旧状态（导航栏、已渲染列表）一并丢弃。
        //    用 replace 而非 assign，避免用户按「后退」回到已登录的页面快取。
        location.replace('/')
      },
    })
    inner.append(who, out)
  }

  host.replaceChildren(inner)
}

/**
 * 监听跨标签页的登录态变化。
 *
 * localStorage 的 storage 事件只会派给**其它**标签页，所以两处都要处理：
 *   - 别的标签登出 → 本页重绘导航（变回未登录），避免“已登出却还显示用户名”
 *   - 用户按后退回到缓存页 → pageshow 时重绘，避免拿到旧登录态
 *
 * 只影响 UI 显隐；真正的鉴权始终在服务端（token 已清则请求自然 401）。
 */
export function watchAuthChanges() {
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === 'token') renderNav()
  })
  // bfcache 恢复：页面可能从内存里回来，需重新对一下算
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) renderNav()
  })
}

// ---------------------------------------------------------------------------
// toast（设计文档「按钮状态」：成功绿 / 失败红）
// ---------------------------------------------------------------------------

export function toast(message, kind = 'ok') {
  let host = document.getElementById('toast-host')
  if (!host) {
    host = el('div', { id: 'toast-host', class: 'toast-host' })
    document.body.append(host)
  }
  const node = el('div', { class: `toast toast-${kind}`, text: message })
  host.append(node)
  setTimeout(() => node.remove(), 3600)
}

// ---------------------------------------------------------------------------
// 空状态 / 加载态
// ---------------------------------------------------------------------------

export function emptyState(message, action) {
  const box = el('div', { class: 'empty' }, [el('div', { class: 'empty-icon', text: '📭' })])
  box.append(el('p', { text: message }))
  if (action) {
    box.append(el('a', { class: 'btn btn-primary', href: action.href, text: action.label }))
  }
  return box
}

export function loadingState(message = '加载中…') {
  return el('p', { class: 'muted', text: message })
}

/** 稳定的时间展示：ISO → 本地「YYYY-MM-DD HH:MM」。解析失败则原样返回。 */
export function formatTime(iso) {
  const ms = Date.parse(text(iso))
  if (Number.isNaN(ms)) return text(iso)
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 按 UTC 日期展示「YYYY-MM-DD」（day/range 模式的 time 是 UTC 零点，必须用 UTC 取日期）。 */
export function formatDay(iso) {
  const ms = Date.parse(text(iso))
  if (Number.isNaN(ms)) return text(iso)
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * 新闻条的「时间标签」：有自定义词条就显示词条，否则按时间形态展示
 *   exact → 本地时间戳；day → 'YYYY-MM-DD'；range → 'YYYY-MM-DD ~ YYYY-MM-DD'
 * 与后端 toNews 的字段一一对应（契约 §4.2）。
 *
 * @param {{time?:string, time_mode?:string, range_end?:string|null, time_label?:string|null}} n
 */
/**
 * 日期部分（词条之后追加）：exact → 本地时间戳；day → 'YYYY-MM-DD'；
 * range → '起 ~ 止'。
 */
function newsDateText(n) {
  if (n.time_mode === 'day') return formatDay(n.time)
  if (n.time_mode === 'range') {
    const start = formatDay(n.time)
    const end = n.range_end ? formatDay(n.range_end) : ''
    return end && end !== start ? `${start} ~ ${end}` : start
  }
  return formatTime(n.time)
}

/**
 * V1.1.2：有词条时**同时**显示词条与日期（此前只显示词条，日期被吞掉）。
 */
export function newsTimeText(n) {
  const date = newsDateText(n)
  if (n.time_label) return date ? `${n.time_label} · ${date}` : n.time_label
  return date
}

// ---------------------------------------------------------------------------
// 新闻时间形态（契约 §4.2，迁移 0010）—— home.js / news.js 共用
// ---------------------------------------------------------------------------
// 三种形态（time_mode）：
//   exact —— 精确时间：datetime-local，按时间戳排序
//   day   —— 精确到天：date，服务端把 time 归一为当天 00:00:00 UTC
//   range —— 时间区间：两个 date（起止），**以区间头一天排序**，range_end 仅用于展示
// 每种形态下都可以再填一个「时间词条」（time_label）作为显示文本（选填）。

export const TIME_MODE_OPTIONS = Object.freeze([
  { value: 'exact', label: '精确时间' },
  { value: 'day', label: '精确到天' },
  { value: 'range', label: '时间区间' },
])

/** 推断一条已有新闻的时间形态（旧数据没有 time_mode 字段 → exact）。 */
export function newsTimeMode(n) {
  return n?.time_mode === 'day' || n?.time_mode === 'range' ? n.time_mode : 'exact'
}

/** ISO → date 输入框要的 'YYYY-MM-DD'（UTC 日期，供 day/range 用）。 */
export function toDateInput(iso) {
  const ms = Date.parse(String(iso ?? ''))
  if (Number.isNaN(ms)) return ''
  return new Date(ms).toISOString().slice(0, 10)
}

/** 本地时区的「今天」'YYYY-MM-DD'。 */
export function todayDate() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** 本地时区的「现在」datetime-local 值 'YYYY-MM-DDTHH:MM'。 */
export function nowDatetimeLocal() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/**
 * ISO 字符串 → datetime-local 输入框要的 'YYYY-MM-DDTHH:MM'（**本地时区**）。
 *
 * 与 toDateInput 的区别：那个按 UTC 取日期（day/range 的排序键就是 UTC 零点），
 * 这个按本地时区取（datetime-local 存的是用户本地的时间）。
 * 解析失败返回空串 —— 调用方用 `|| nowDatetimeLocal()` 兜底。
 *
 * @param {string} iso
 * @returns {string}
 */
export function toDatetimeLocal(iso) {
  const ms = Date.parse(String(iso ?? ''))
  if (Number.isNaN(ms)) return ''
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 时间形态选择器（time_mode 下拉）。供发布/编辑表单共用。
 *
 * @param {string} [selected] 当前形态（缺省 exact）
 * @returns {HTMLSelectElement}
 */
export function timeModeSelect(selected = 'exact') {
  return el(
    'select',
    {},
    TIME_MODE_OPTIONS.map((o) =>
      el('option', { value: o.value, text: o.label, selected: o.value === selected }),
    ),
  )
}
