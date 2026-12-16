// ============================================================================
// public/js/admin.js —— 管理后台：用户权限 + 内容可见性
//
// 契约：docs/api-contract.md §4.1（用户）、§4.7（可见性）
//
// 安全：所有用户内容一律经 el() 走 textContent —— 本文件不出现 innerHTML。
//
// ⚠️ 这里的 admin 判断**只决定页面显不显示**。非 admin 就算手工改 localStorage
//    让页面渲染出来，两个接口也会分别以 403 拒绝（/api/admin/* 整段 requireAdmin，
//    可见性端点内部同样 requireAdmin）。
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

const USERS_PAGE = 20
const CONTENT_PAGE = 20

const ROLES = [
  { value: 'read-only', label: '只读' },
  { value: 'co-creator', label: '共创者' },
  { value: 'admin', label: '管理员' },
]

const VISIBILITIES = [
  { value: 'public', label: '公开（所有人）' },
  { value: 'internal', label: '内部（需登录）' },
  { value: 'admin_only', label: '仅管理员' },
]

/**
 * 内容类型元数据。listKey 是各自列表接口的响应键名（契约 §4.2 / §4.3），
 * 单条可见性接口的响应键名另有一套单数写法，见 visibilityPatchKey。
 */
const CONTENT_TYPES = {
  news: {
    label: '新闻',
    listPath: '/api/news',
    listKey: 'news',
    responseKey: 'news',
    titleOf: (row) => row.content?.slice(0, 60) || '（无正文）',
  },
  biographies: {
    label: '纪传',
    listPath: '/api/biographies',
    listKey: 'biographies',
    responseKey: 'biography',
    titleOf: (row) => row.title || '（无标题）',
  },
  events: {
    label: '编年',
    listPath: '/api/events',
    listKey: 'events',
    responseKey: 'event',
    titleOf: (row) => row.title || '（无标题）',
  },
}

const user = getUser()
const isAdmin = user?.role === 'admin'

renderNav()

// 启动调用放在文件末尾（见底部）：mountContent / mountUsers 会立刻读到
// contentState / usersState，而那些是 const 声明，提前调用会因暂时性死区
// （TDZ）抛 ReferenceError。这一点在 jsdom 测试里真实踩到过。

// ---------------------------------------------------------------------------
// 非 admin 引导
// ---------------------------------------------------------------------------

function showDenied() {
  const host = document.getElementById('admin-denied')
  host.hidden = false
  host.append(
    user
      ? emptyState('这个页面只对管理员开放。如需权限，请联系管理员调整你的角色。')
      : emptyState('请先登录管理员账号', { href: '/login', label: '去登录' }),
  )
}

// ---------------------------------------------------------------------------
// 用户与权限
// ---------------------------------------------------------------------------

const usersState = { offset: 0, total: 0 }

function mountUsers() {
  const section = document.getElementById('users-section')
  section.hidden = false

  document.getElementById('users-prev').addEventListener('click', () => {
    if (usersState.offset === 0) return
    usersState.offset = Math.max(0, usersState.offset - USERS_PAGE)
    loadUsers()
  })
  document.getElementById('users-next').addEventListener('click', () => {
    if (usersState.offset + USERS_PAGE >= usersState.total) return
    usersState.offset += USERS_PAGE
    loadUsers()
  })

  loadUsers()
}

async function loadUsers() {
  const host = document.getElementById('users-list')
  host.replaceChildren(loadingState())

  try {
    const data = await request(
      `/api/admin/users?limit=${USERS_PAGE}&offset=${usersState.offset}`,
    )
    usersState.total = data.total ?? 0
    document.getElementById('users-total').textContent = `共 ${usersState.total} 人`

    if (!data.users || data.users.length === 0) {
      host.replaceChildren(emptyState('还没有用户。'))
      return
    }

    host.replaceChildren(...data.users.map(renderUserRow))
  } catch (err) {
    host.replaceChildren(
      emptyState(err.status === 403 ? '你没有管理员权限' : err.message ?? '加载失败'),
    )
  }
}

function renderUserRow(u) {
  const select = el(
    'select',
    { class: 'role-select' },
    ROLES.map((r) =>
      el('option', { value: r.value, text: r.label, selected: r.value === u.role }),
    ),
  )

  // 记录初始值：改动失败要能回滚，否则界面显示的值与库中不一致
  let currentRole = u.role

  select.addEventListener('change', async () => {
    const nextRole = select.value
    select.disabled = true
    try {
      const data = await request(`/api/admin/users/${u.id}/role`, {
        method: 'PATCH',
        body: { role: nextRole },
      })
      currentRole = data.user?.role ?? nextRole
      select.value = currentRole
      toast(`已把 ${u.username} 设为${roleLabel(currentRole)}`)

      // 改的是自己：本地 token 里的 role 已过时，必须重新登录才能看到新权限。
      // 不主动登出（可能只是把自己提成 admin，登出反而打断操作），但要说清楚。
      if (String(u.id) === String(user.id)) {
        toast('你改了自己的角色，请重新登录后生效', 'err')
      }
    } catch (err) {
      // 409 = 要降级最后一个 admin（后端原子保护，契约 §4.1）
      if (err.status === 409) {
        toast('不能降级最后一个管理员', 'err')
      } else if (err.status === 403) {
        toast('你没有管理员权限', 'err')
      } else {
        toast(err.message ?? '修改失败', 'err')
      }
      select.value = currentRole // 回滚到库中真实值
    } finally {
      select.disabled = false
    }
  })

  const isSelf = String(u.id) === String(user.id)

  return el('article', { class: 'item user-row' }, [
    el('div', { class: 'item-head' }, [
      el('span', { class: 'item-title', text: u.username }),
      isSelf ? el('span', { class: 'tag tag-public', text: '你' }) : null,
      el('span', { class: 'muted small', text: `#${u.id}` }),
      el('span', { class: 'muted small', text: formatTime(u.created_at) }),
    ]),
    el('div', { class: 'item-foot' }, [
      el('span', { class: 'muted small', text: '角色' }),
      select,
    ]),
  ])
}

function roleLabel(value) {
  return ROLES.find((r) => r.value === value)?.label ?? value
}

// ---------------------------------------------------------------------------
// 内容可见性
// ---------------------------------------------------------------------------

const contentState = { type: 'news', offset: 0, total: 0 }

function mountContent() {
  const section = document.getElementById('content-section')
  section.hidden = false

  const typeSelect = document.getElementById('content-type')
  typeSelect.addEventListener('change', () => {
    contentState.type = typeSelect.value
    contentState.offset = 0
    contentState.total = 0
    loadContent()
  })

  document.getElementById('content-prev').addEventListener('click', () => {
    if (contentState.offset === 0) return
    contentState.offset = Math.max(0, contentState.offset - CONTENT_PAGE)
    loadContent()
  })
  document.getElementById('content-next').addEventListener('click', () => {
    if (contentState.offset + CONTENT_PAGE >= contentState.total) return
    contentState.offset += CONTENT_PAGE
    loadContent()
  })

  loadContent()
}

async function loadContent() {
  const host = document.getElementById('content-list')
  const meta = CONTENT_TYPES[contentState.type]
  host.replaceChildren(loadingState())

  try {
    // 以 admin 身份拉列表：admin 不过滤可见性，因此能看到全部内容
    const data = await request(
      `${meta.listPath}?limit=${CONTENT_PAGE}&offset=${contentState.offset}`,
    )
    const rows = data[meta.listKey] ?? []
    contentState.total = data.total ?? 0
    document.getElementById('content-total').textContent = `共 ${contentState.total} 条`

    if (rows.length === 0) {
      host.replaceChildren(emptyState(`还没有${meta.label}。`))
      return
    }

    host.replaceChildren(...rows.map((row) => renderContentRow(meta, row)))
  } catch (err) {
    host.replaceChildren(
      emptyState(err.status === 403 ? '你没有管理员权限' : err.message ?? '加载失败'),
    )
  }
}

function renderContentRow(meta, row) {
  const select = el(
    'select',
    { class: 'visibility-select' },
    VISIBILITIES.map((v) =>
      el('option', { value: v.value, text: v.label, selected: v.value === row.visibility }),
    ),
  )

  let current = row.visibility

  select.addEventListener('change', async () => {
    const next = select.value
    select.disabled = true
    try {
      const data = await request(
        `/api/content/${contentState.type}/${row.id}/visibility`,
        { method: 'PATCH', body: { visibility: next } },
      )
      current = data[meta.responseKey]?.visibility ?? next
      select.value = current
      toast(`已设为${visibilityLabel(current)}`)
    } catch (err) {
      if (err.status === 403) toast('你没有管理员权限', 'err')
      else if (err.status === 404) toast('内容不存在或类型不对', 'err')
      else toast(err.message ?? '修改失败', 'err')
      select.value = current // 回滚
    } finally {
      select.disabled = false
    }
  })

  // ---- 定向隐藏（契约 §4.8）----
  // 整组覆盖语义：面板里勾完点保存，一次提交完整名单。
  const hiddenIds = Array.isArray(row.hidden_for_user_ids) ? row.hidden_for_user_ids : []
  const hidePanel = el('div', { class: 'hide-panel', hidden: true })
  const hideBtn = el('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: hiddenIds.length > 0 ? `对 ${hiddenIds.length} 人隐藏` : '对谁隐藏',
  })

  hideBtn.addEventListener('click', async () => {
    if (!hidePanel.hidden) {
      hidePanel.hidden = true
      hideBtn.textContent = hiddenIds.length > 0 ? `对 ${hiddenIds.length} 人隐藏` : '对谁隐藏'
      return
    }
    hidePanel.hidden = false
    hideBtn.textContent = '收起'
    await renderHidePanel(meta, row, hiddenIds, hidePanel, hideBtn)
  })

  return el('article', { class: 'item' }, [
    el('div', { class: 'item-head' }, [
      el('span', { class: 'item-title', text: meta.titleOf(row) }),
      el('span', { class: `tag tag-${current}`, text: visibilityLabel(current) }),
      hiddenIds.length > 0
        ? el('span', { class: 'tag tag-admin_only', text: `对 ${hiddenIds.length} 人隐藏` })
        : null,
      el('span', { class: 'muted small', text: row.author_nickname ?? '' }),
      el('span', { class: 'muted small', text: formatTime(row.created_at) }),
    ]),
    el('div', { class: 'item-foot' }, [
      el('span', { class: 'muted small', text: '可见性' }),
      select,
      hideBtn,
    ]),
    hidePanel,
  ])
}

/**
 * 渲染「对谁隐藏」面板：用户列表 + 勾选框 + 保存。
 *
 * 为什么每次展开都重新拉用户列表：用户可能刚注册/被删，
 * 用缓存会让管理员在旧名单上操作。这一页不是高频操作，不值得为此做缓存失效。
 */
async function renderHidePanel(meta, row, currentHidden, panel, btn) {
  panel.replaceChildren(loadingState('加载用户列表…'))

  let users = []
  try {
    const data = await request('/api/admin/users?limit=100&offset=0')
    users = data.users ?? []
  } catch (err) {
    panel.replaceChildren(
      el('p', { class: 'muted small', text: err.message ?? '用户列表加载失败' }),
    )
    return
  }

  const hiddenSet = new Set(currentHidden)
  const boxes = []

  const list = el('div', { class: 'hide-users' })
  for (const u of users) {
    const box = el('input', { type: 'checkbox', value: String(u.id) })
    box.checked = hiddenSet.has(u.id)
    boxes.push(box)
    list.append(
      el('label', { class: 'hide-user' }, [
        box,
        el('span', { text: `${u.username}（${roleLabel(u.role)}）` }),
      ]),
    )
  }

  const status = el('span', { class: 'muted small', text: '' })
  const saveBtn = el('button', { class: 'btn btn-primary', type: 'button', text: '保存名单' })

  saveBtn.addEventListener('click', async () => {
    const selected = boxes.filter((b) => b.checked).map((b) => Number(b.value))
    saveBtn.disabled = true
    status.textContent = '保存中…'
    try {
      const data = await request(`/api/content/${contentState.type}/${row.id}/hidden`, {
        method: 'PATCH',
        body: { user_ids: selected },
      })
      const result = data.hidden_for_user_ids ?? []
      row.hidden_for_user_ids = result
      status.textContent = ''
      btn.textContent = result.length > 0 ? `对 ${result.length} 人隐藏` : '对谁隐藏'
      toast(result.length > 0 ? `已对 ${result.length} 人隐藏` : '已取消全部隐藏')
      // 重新拉列表，让顶部的标记与过滤后的视图保持一致
      loadContent()
    } catch (err) {
      if (err.status === 403) toast('你没有管理员权限', 'err')
      else if (err.status === 404) toast('内容不存在或类型不对', 'err')
      else toast(err.message ?? '保存失败', 'err')
      status.textContent = '保存失败'
      saveBtn.disabled = false
    }
  })

  panel.replaceChildren(
    el('p', { class: 'muted small', text: '勾选的人将看不到这条内容（列表与详情都看不到）。不勾任何人 = 全部可见。' }),
    list,
    el('div', { class: 'actions' }, [saveBtn, status]),
  )
}

function visibilityLabel(value) {
  return VISIBILITIES.find((v) => v.value === value)?.label ?? value
}

// ---------------------------------------------------------------------------
// 启动（必须在所有 const 声明之后）
// ---------------------------------------------------------------------------

if (!isAdmin) {
  showDenied()
} else {
  mountUsers()
  mountContent()
}
