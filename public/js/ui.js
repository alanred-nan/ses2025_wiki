// ============================================================================
// public/js/ui.js —— 全站共用的小工具：导航、toast、安全文本、空状态
//
// 安全底线（Implementation.md W5 交叉 review 项）：
//   本文件**不提供**任何 innerHTML 写入用户数据的入口。
//   所有来自服务端的字符串一律经 text() 走 textContent。
// ============================================================================

import { clearToken, getUser } from './api.js'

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
    else node.setAttribute(key, text(value))
  }
  for (const child of children) {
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
  { href: '/login', label: '登录', hideWhenLoggedIn: true },
]

/**
 * 渲染顶部导航。登录态以「有 token」为准；真伪由服务端判定。
 * 当前页高亮用橙色 3px 下划线（设计文档「导航栏」）。
 */
export function renderNav() {
  const host = document.getElementById('nav')
  if (!host) return

  const user = getUser()
  const path = location.pathname === '/' ? '/' : location.pathname.replace(/\/$/, '')

  host.className = 'nav'
  const inner = el('div', { class: 'nav-inner' })

  for (const item of NAV_ITEMS) {
    if (item.loginOnly && !user) continue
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

  // 已登录：显示邮箱 + 退出
  if (user) {
    const who = el('span', { class: 'nav-user', text: user.email })
    const out = el('button', {
      class: 'btn btn-ghost',
      type: 'button',
      text: '退出',
      onclick: () => {
        clearToken()
        location.href = '/'
      },
    })
    inner.append(who, out)
  }

  host.replaceChildren(inner)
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
