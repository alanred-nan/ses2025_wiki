// ============================================================================
// public/js/feedback.js —— 反馈页（契约 §4.6）
//
// 页面按身份分三块，**互斥展示**：
//   1. co-creator / admin  → 提交表单
//   2. read-only           → 提示「需要共创者权限」
//   3. 未登录              → 提示去登录
//   admin 额外多一块管理面板（列表 + 状态筛选 + 标记已处理）。
//
// 安全：所有用户内容一律经 el() 走 textContent —— 本文件不出现 innerHTML。
//
// ⚠️ 这里的身份判断**只用于 UI 显隐**。即使有人改了 localStorage 里的 token
//    让表单显示出来，POST 仍会被服务端 403 拦下（契约 §4.6.1 #1）。
// ============================================================================

import { getUser, request } from './api.js'
import {
  el,
  emptyState,
  formatTime,
  loadingState,
  renderNav,
  toast,
} from './ui.js'

const CONTENT_MAX = 1000
const PAGE_LIMIT = 20

const composerHost = document.getElementById('feedback-composer')
const noticeHost = document.getElementById('feedback-notice')
const adminHost = document.getElementById('feedback-admin')

renderNav()

// ---------------------------------------------------------------------------
// 身份
// ---------------------------------------------------------------------------

const user = getUser()
const isAdmin = user?.role === 'admin'
const canSubmit = user?.role === 'admin' || user?.role === 'co-creator'

// ---------------------------------------------------------------------------
// 三态引导（未登录 / 角色不足）
// ---------------------------------------------------------------------------

function renderNotice() {
  if (user && canSubmit) return

  noticeHost.hidden = false
  if (!user) {
    noticeHost.append(
      emptyState('登录后即可提交反馈（需要共创者及以上权限）', {
        href: '/login',
        label: '去登录',
      }),
    )
  } else {
    noticeHost.append(
      emptyState('你的账号是只读角色，暂时不能提交反馈。需要的话请联系管理员调整权限。'),
    )
  }
}

// ---------------------------------------------------------------------------
// 提交表单（co-creator+）
// ---------------------------------------------------------------------------

function renderComposer() {
  if (!canSubmit) return
  composerHost.hidden = false

  const counter = el('span', { class: 'counter', text: `0 / ${CONTENT_MAX}` })
  const textarea = el('textarea', {
    class: 'feedback-input',
    id: 'feedback-content',
    rows: '6',
    maxlength: String(CONTENT_MAX),
    placeholder: '例如：新闻页在手机上翻页按钮太小；希望纪传能按年份排序……',
  })

  textarea.addEventListener('input', () => {
    counter.textContent = `${textarea.value.length} / ${CONTENT_MAX}`
  })

  const submitBtn = el('button', {
    class: 'btn btn-primary',
    type: 'submit',
    text: '提交反馈',
  })

  const form = el('form', { class: 'feedback-form' }, [
    el('div', { class: 'field' }, [
      el('label', { for: 'feedback-content', text: '反馈内容' }),
      textarea,
      el('div', { class: 'counter-row' }, [
        counter,
        el('span', { class: 'muted small', text: '提交后只有管理员能看到' }),
      ]),
    ]),
  ])
  form.append(submitBtn)

  form.addEventListener('submit', async (e) => {
    e.preventDefault()

    const content = textarea.value.trim()
    if (content.length === 0) {
      toast('请先写点内容', 'err')
      return
    }

    // 防重复提交：一次点击可能因网络慢被连点，服务端没有幂等键，
    // 客户端拦住是最省事的办法。
    submitBtn.disabled = true
    submitBtn.textContent = '提交中…'

    try {
      await request('/api/feedback', { method: 'POST', body: { content } })
      textarea.value = ''
      counter.textContent = `0 / ${CONTENT_MAX}`
      toast('已提交，感谢反馈')
      // 管理员提交后顺手刷新自己的面板
      if (isAdmin) reloadList()
    } catch (err) {
      if (err.status === 401) {
        toast('登录已过期，请重新登录', 'err')
      } else if (err.status === 403) {
        toast('没有提交权限', 'err')
      } else {
        toast(err.message ?? '提交失败', 'err')
      }
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = '提交反馈'
    }
  })

  composerHost.append(el('h2', { text: '提交反馈' }), form)
}

// ---------------------------------------------------------------------------
// 管理员面板
// ---------------------------------------------------------------------------

let state = { status: '', offset: 0, total: 0 }
let listHost = null

function renderAdminShell() {
  if (!isAdmin) return
  adminHost.hidden = false

  const statusSelect = el('select', { class: 'feedback-status-filter' }, [
    el('option', { value: '', text: '全部' }),
    el('option', { value: 'open', text: '未处理' }),
    el('option', { value: 'done', text: '已处理' }),
  ])
  statusSelect.addEventListener('change', () => {
    state = { status: statusSelect.value, offset: 0, total: 0 }
    reloadList()
  })

  listHost = el('div', { class: 'list' })

  const prevBtn = el('button', { class: 'btn btn-ghost', type: 'button', text: '上一页' })
  const nextBtn = el('button', { class: 'btn btn-ghost', type: 'button', text: '下一页' })
  prevBtn.addEventListener('click', () => {
    if (state.offset === 0) return
    state.offset = Math.max(0, state.offset - PAGE_LIMIT)
    reloadList()
  })
  nextBtn.addEventListener('click', () => {
    if (state.offset + PAGE_LIMIT >= state.total) return
    state.offset += PAGE_LIMIT
    reloadList()
  })

  adminHost.append(
    el('h2', { text: '全部反馈（仅管理员可见）' }),
    el('div', { class: 'list-head' }, [
      el('span', { class: 'muted', text: '状态筛选' }),
      statusSelect,
    ]),
    listHost,
    el('div', { class: 'pager' }, [prevBtn, nextBtn]),
  )
}

/** 单条反馈卡片。 */
function renderItem(fb) {
  const isDone = fb.status === 'done'

  const toggleBtn = el('button', {
    class: `btn ${isDone ? 'btn-ghost' : 'btn-primary'}`,
    type: 'button',
    text: isDone ? '标记为未处理' : '标记已处理',
  })
  toggleBtn.addEventListener('click', async () => {
    toggleBtn.disabled = true
    const next = isDone ? 'open' : 'done'
    try {
      await request(`/api/feedback/${fb.id}`, { method: 'PATCH', body: { status: next } })
      toast(next === 'done' ? '已标记为已处理' : '已恢复为未处理')
      // 在「未处理」筛选下标记完成，该条会离开当前列表 —— 重新拉一次最直观
      reloadList()
    } catch (err) {
      toast(err.message ?? '操作失败', 'err')
      toggleBtn.disabled = false
    }
  })

  return el('article', { class: `item${isDone ? ' is-done' : ''}` }, [
    el('div', { class: 'item-head' }, [
      el('span', { class: 'item-title', text: fb.author_nickname }),
      el('span', {
        class: `tag ${isDone ? 'tag-internal' : 'tag-public'}`,
        text: isDone ? '已处理' : '未处理',
      }),
      el('span', { class: 'muted small', text: formatTime(fb.created_at) }),
    ]),
    el('div', { class: 'item-content', text: fb.content }),
    el('div', { class: 'item-foot' }, [
      isDone && fb.resolved_at
        ? el('span', { class: 'muted small', text: `处理于 ${formatTime(fb.resolved_at)}` })
        : null,
      toggleBtn,
    ]),
  ])
}

async function reloadList() {
  if (!isAdmin || !listHost) return
  listHost.replaceChildren(loadingState())

  const params = new URLSearchParams()
  if (state.status) params.set('status', state.status)
  params.set('limit', String(PAGE_LIMIT))
  params.set('offset', String(state.offset))

  try {
    const data = await request(`/api/feedback?${params}`)
    state.total = data.total ?? 0

    if (!data.feedbacks || data.feedbacks.length === 0) {
      listHost.replaceChildren(
        emptyState(
          state.status === 'open' ? '没有未处理的反馈，清爽。' : '这里还没有反馈。',
        ),
      )
      return
    }

    listHost.replaceChildren(...data.feedbacks.map(renderItem))
  } catch (err) {
    if (err.status === 401) {
      listHost.replaceChildren(emptyState('登录已过期，请重新登录', { href: '/login', label: '去登录' }))
    } else if (err.status === 403) {
      // token 里的 role 是旧快照，被降权时会走到这里
      listHost.replaceChildren(emptyState('只有管理员能查看反馈列表'))
    } else {
      listHost.replaceChildren(emptyState(err.message ?? '加载失败'))
    }
  }
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

renderNotice()
renderComposer()
renderAdminShell()
reloadList()
