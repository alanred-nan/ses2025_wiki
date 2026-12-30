// ============================================================================
// public/js/discussions.js —— 讨论区（契约 §4.5）
//
// 三条硬约定：
//   1. 匿名可读：GET /api/posts 不要求 token，未登录也要能看到讨论
//   2. 发帖限额 3 条/日（UTC+8 日切），**admin 不限**：429 时把 quota.reset_at 告诉用户
//   3. admin 的「隐藏」是可逆的**软隐藏**，不是删除；非 admin 看不到该条
//
// 安全：所有用户内容一律经 el() 走 textContent —— 本文件不出现 innerHTML。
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

const POST_MAX = 2000
const REPLY_MAX = 500
const PAGE_LIMIT = 20

const listHost = document.getElementById('post-list')
const composer = document.getElementById('composer')
const quotaHost = document.getElementById('quota')

let page = 0
let quota = null

renderNav()

// ---------------------------------------------------------------------------
// 当前用户（仅用于 UI 显隐；真正权限在服务端）
// ---------------------------------------------------------------------------

function currentUser() {
  return getUser()
}

// ---------------------------------------------------------------------------
// 配额展示
// ---------------------------------------------------------------------------

function resetText(resetAt) {
  const ms = Date.parse(String(resetAt ?? ''))
  if (Number.isNaN(ms)) return ''
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function renderQuota() {
  if (!quotaHost) return
  if (!quota) {
    quotaHost.textContent = ''
    return
  }

  // admin 不受限额（契约 §4.5.1 规则 3.1）：显示「不限」，不显示剩余次数
  if (quota.unlimited) {
    quotaHost.textContent = `发帖不限（今日已发 ${quota.used} 条）`
    return
  }

  const { remaining, limit, reset_at } = quota
  quotaHost.textContent =
    remaining > 0
      ? `今日还可发 ${remaining} / ${limit} 条`
      : `今日发帖额度已用完（${resetText(reset_at)} 重置）`
}

/** 发帖区：未登录 → 登录引导；已登录 → 显示输入框。
 *  ⚠️ 不能用 replaceChildren 销毁表单 —— 否则登录后无法恢复。
 *     改为在表单前后插入/移除提示节点，表单本体永远留在 DOM 里。 */
function renderComposer() {
  const user = currentUser()
  if (!composer) return

  // 登录引导节点（未登录时插入，登录后移除）
  let hint = composer.querySelector('.login-hint')

  if (!user) {
    // 隐藏真实表单字段，但保留在 DOM 里（不做破坏性替换）
    for (const n of composer.querySelectorAll('.field, .actions')) n.hidden = true
    if (!hint) {
      hint = el('div', { class: 'login-hint' }, [
        el('p', { class: 'muted', text: '登录后即可参与讨论。' }),
        el('a', { class: 'btn', href: '/login', text: '去登录' }),
      ])
      composer.prepend(hint)
    }
    return
  }

  if (hint) hint.remove()
  for (const n of composer.querySelectorAll('.field, .actions')) n.hidden = false

  // 额度用尽：禁用提交。
  //
  // ⚠️ 必须显式判断 unlimited，不能只靠 remaining：
  // admin 的 quota 是 { limit: null, remaining: null, unlimited: true }，
  // 而 JS 里 `null <= 0` 为 **true** —— 会误判成"额度已用完"，
  // 把管理员的发布按钮禁掉（真实踩过：顶部显示"发帖不限"、
  // 按钮却是"今日额度已用完"）。
  const exhausted =
    quota !== null && !quota.unlimited && typeof quota.remaining === 'number' && quota.remaining <= 0
  const textarea = composer.querySelector('#post-content')
  const submit = composer.querySelector('#post-submit')
  if (textarea) textarea.disabled = exhausted
  if (submit) {
    submit.disabled = exhausted
    submit.textContent = exhausted ? '今日额度已用完' : '发布'
  }
}

// ---------------------------------------------------------------------------
// 定向隐藏：用户列表（仅 admin）
// ---------------------------------------------------------------------------

let userCache = null

/** 拉取用户列表用于「对谁隐藏」选择。失败则返回空数组（不影响主流程）。 */
async function loadUsers() {
  if (userCache) return userCache
  try {
    const data = await request('/api/admin/users?limit=100&offset=0')
    userCache = data.users ?? []
  } catch {
    userCache = []
  }
  return userCache
}

/**
 * 展示名兜底：服务端已经给出 author_nickname（含“空昵称→用户名”的回退），
 * 这里只做超长截断 —— 用户名最长 32 字，不会太长，但列表里仍需保持整齐。
 */
function shortName(name) {
  const s = String(name ?? '')
  return s.length > 32 ? `${s.slice(0, 31)}…` : s
}

/**
 * admin 的隐藏控制区：全局开关 + 按用户勾选。
 * 返回一个 details 元素，不干扰阅读流。
 */
function hidePanel(kind, item, reload) {
  const wrap = el('details', { class: 'hide-panel' })
  wrap.append(el('summary', { class: 'muted small', text: '隐藏设置' }))

  // -- 全局隐藏开关 --
  const globalBox = el('input', { type: 'checkbox' })
  globalBox.checked = item.is_hidden === true
  const globalRow = el('label', { class: 'hide-row' }, [
    globalBox,
    document.createTextNode(' 对所有人隐藏（全局）'),
  ])

  // -- 按用户勾选 --
  const listBox = el('div', { class: 'hide-users', text: '加载用户…' })
  const selected = new Set(item.hidden_for_user_ids ?? [])

  const apply = async (payload, btn) => {
    btn.disabled = true
    try {
      await request(`/api/${kind === 'post' ? 'posts' : 'replies'}/${item.id}/hidden`, {
        method: 'PATCH',
        body: payload,
      })
      toast('已更新隐藏设置')
      reload()
    } catch (err) {
      toast(err.message, 'err')
      btn.disabled = false
    }
  }

  const targetedBtn = el('button', { class: 'btn btn-ghost small', type: 'button', text: '保存定向隐藏' })

  loadUsers().then((users) => {
    if (users.length === 0) {
      listBox.textContent = '暂无其他用户'
      return
    }
    listBox.replaceChildren(
      ...users.map((u) => {
        const cb = el('input', { type: 'checkbox', value: String(u.id) })
        cb.checked = selected.has(u.id)
        return el('label', { class: 'hide-user' }, [
          cb,
          document.createTextNode(` ${shortName(u.username)}（${u.role}）`),
        ])
      }),
    )
  })

  targetedBtn.addEventListener('click', () => {
    const ids = [...listBox.querySelectorAll('input:checked')].map((cb) => Number(cb.value))
    apply({ hidden_for_user_ids: ids }, targetedBtn)
  })

  globalBox.addEventListener('change', () => {
    apply({ is_hidden: globalBox.checked }, globalBox)
  })

  wrap.append(globalRow, listBox, el('div', { class: 'actions' }, [targetedBtn]))
  return wrap
}

/** 已隐藏标记：区分全局 / 定向，admin 才看得到。 */
function hiddenTags(item) {
  const tags = []
  if (item.is_hidden) {
    tags.push(el('span', { class: 'tag tag-admin_only', text: '全局隐藏' }))
  }
  const targeted = item.hidden_for_user_ids ?? []
  if (targeted.length > 0) {
    tags.push(
      el('span', {
        class: 'tag tag-internal',
        text: `对 ${targeted.length} 人隐藏`,
      }),
    )
  }
  return tags
}

/**
 * 删除按钮：本人或 admin 可见。
 * 讨论区是**软删除**（契约 §4.5.1 #8）：服务端置 is_hidden = 1，内容仍在库里。
 */
function deleteButton(kind, item, reload) {
  const user = currentUser()
  if (!user) return null
  const mine = item.user_id === user.id
  if (user.role !== 'admin' && !mine) return null

  const btn = el('button', { class: 'btn btn-ghost small', type: 'button', text: '删除' })
  btn.addEventListener('click', async () => {
    if (!confirm('确定删除？删除后该内容将对所有人不可见。')) return
    btn.disabled = true
    try {
      await request(`/api/${kind === 'post' ? 'posts' : 'replies'}/${item.id}`, {
        method: 'DELETE',
      })
      toast('已删除')
      reload()
    } catch (err) {
      toast(err.message, 'err')
      btn.disabled = false
    }
  })
  return btn
}

// ---------------------------------------------------------------------------
// 渲染：单条帖子 / 单条回复
// ---------------------------------------------------------------------------

function replyNode(reply, post, reload) {
  const user = currentUser()
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: shortName(reply.author_nickname) }),
    el('span', { class: 'muted small', text: formatTime(reply.created_at) }),
  ])
  if (user?.role === 'admin') head.append(...hiddenTags(reply))

  const isHidden = reply.is_hidden === true || (reply.hidden_for_user_ids ?? []).length > 0
  const body = el('div', { class: 'item-content', text: reply.content })

  const del = deleteButton('reply', reply, reload)
  if (del) head.append(del)

  const children = [head, body]
  if (user?.role === 'admin') children.push(hidePanel('reply', reply, reload))
  return el('div', { class: `reply${isHidden ? ' is-hidden' : ''}` }, children)
}

function replyForm(post, reload) {
  const user = currentUser()
  if (!user) {
    return el('p', { class: 'muted small' }, [
      el('a', { href: '/login', text: '登录' }),
      document.createTextNode('后可回复'),
    ])
  }

  const input = el('textarea', {
    rows: '2',
    maxlength: String(REPLY_MAX),
    placeholder: `回复（最多 ${REPLY_MAX} 字）`,
  })
  const btn = el('button', { class: 'btn btn-ghost small', type: 'button', text: '发送回复' })
  const counter = el('div', { class: 'counter', text: `0 / ${REPLY_MAX}` })

  input.addEventListener('input', () => {
    counter.textContent = `${input.value.length} / ${REPLY_MAX}`
  })

  btn.addEventListener('click', async () => {
    const content = input.value.trim()
    if (!content) {
      toast('回复内容不能为空', 'err')
      return
    }
    if (content.length > REPLY_MAX) {
      toast(`回复最多 ${REPLY_MAX} 字`, 'err')
      return
    }
    btn.disabled = true
    try {
      await request(`/api/posts/${post.id}/replies`, {
        method: 'POST',
        body: { content },
      })
      toast('回复成功')
      input.value = ''
      reload()
    } catch (err) {
      toast(err.message, 'err')
      btn.disabled = false
    }
  })

  return el('div', { class: 'reply-form' }, [input, counter, el('div', { class: 'actions' }, [btn])])
}

function postNode(post, reload) {
  const user = currentUser()

  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: shortName(post.author_nickname) }),
    el('span', { class: 'muted small', text: formatTime(post.created_at) }),
    el('span', { class: 'muted small', text: `· ${post.reply_count} 条回复` }),
  ])
  if (user?.role === 'admin') head.append(...hiddenTags(post))

  const replies = (post.replies ?? []).map((r) => replyNode(r, post, reload))
  const isHidden = post.is_hidden === true || (post.hidden_for_user_ids ?? []).length > 0

  const del = deleteButton('post', post, reload)
  if (del) head.append(del)

  const children = [
    head,
    el('div', { class: 'item-content', text: post.content }),
  ]
  if (user?.role === 'admin') children.push(hidePanel('post', post, reload))
  if (replies.length > 0) children.push(el('div', { class: 'replies' }, replies))
  children.push(replyForm(post, reload))

  return el('article', { class: `item post${isHidden ? ' is-hidden' : ''}` }, children)
}

// ---------------------------------------------------------------------------
// 列表加载
// ---------------------------------------------------------------------------

async function load() {
  listHost.replaceChildren(loadingState())
  try {
    // 带上 token 是为了让 admin 看到已隐藏条目 + 拿到自己的 quota
    const data = await request(
      `/api/posts?limit=${PAGE_LIMIT}&offset=${page * PAGE_LIMIT}`,
      { auth: true },
    )

    quota = data.quota ?? null
    renderQuota()
    renderComposer()

    if (!data.posts || data.posts.length === 0) {
      listHost.replaceChildren(
        emptyState('还没有人发帖，来当第一个吧'),
      )
      return
    }

    const nodes = data.posts.map((p) => postNode(p, load))

    // 分页
    const totalPages = Math.max(1, Math.ceil(data.total / PAGE_LIMIT))
    let pager = null
    if (totalPages > 1) {
      pager = el('div', { class: 'item-head', style: 'justify-content:center;margin-top:8px' })
      const prev = el('button', { class: 'btn btn-ghost', type: 'button', text: '上一页' })
      const next = el('button', { class: 'btn btn-ghost', type: 'button', text: '下一页' })
      prev.disabled = page <= 0
      next.disabled = page >= totalPages - 1
      prev.addEventListener('click', () => {
        page -= 1
        load()
        window.scrollTo({ top: 0, behavior: 'smooth' })
      })
      next.addEventListener('click', () => {
        page += 1
        load()
        window.scrollTo({ top: 0, behavior: 'smooth' })
      })
      pager.append(prev, el('span', { class: 'muted', text: ` ${page + 1} / ${totalPages} ` }), next)
    }

    // 两列瀑布流（V1.2 反馈「自动吸附不好」）：grid 按行对齐会让矮卡片
    // 下方留大空隙，改为 JS 左右分列 —— 每列独立堆叠，互不牵拉。
    // 顺序按索引交替（0→左,1→右,2→左…），与原先从左到右的阅读顺序一致。
    if (nodes.length > 0) {
      const colA = el('div', { class: 'masonry-col' })
      const colB = el('div', { class: 'masonry-col' })
      nodes.forEach((n, i) => (i % 2 ? colB : colA).append(n))
      listHost.replaceChildren(el('div', { class: 'masonry-wrap' }, [colA, colB]))
    } else {
      listHost.replaceChildren()
    }
    if (pager) listHost.append(pager)
  } catch (err) {
    listHost.replaceChildren(el('p', { class: 'muted', text: `加载失败：${err.message}` }))
    toast(err.message, 'err')
  }
}

// ---------------------------------------------------------------------------
// 发帖
// ---------------------------------------------------------------------------

function wireComposer() {
  const textarea = document.getElementById('post-content')
  const counter = document.getElementById('post-counter')
  const submit = document.getElementById('post-submit')
  if (!textarea || !submit) return

  textarea.addEventListener('input', () => {
    if (counter) counter.textContent = `${textarea.value.length} / ${POST_MAX}`
  })

  submit.addEventListener('click', async () => {
    const content = textarea.value.trim()
    if (!content) {
      toast('内容不能为空', 'err')
      return
    }
    if (content.length > POST_MAX) {
      toast(`最多 ${POST_MAX} 字`, 'err')
      return
    }

    submit.disabled = true
    try {
      const data = await request('/api/posts', { method: 'POST', body: { content } })
      // 契约 §4.5.4：成功时返回新 quota，立即更新剩余次数
      if (data?.quota) quota = data.quota
      textarea.value = ''
      if (counter) counter.textContent = `0 / ${POST_MAX}`
      toast('发布成功')
      page = 0
      await load()
    } catch (err) {
      // 429：今日额度用尽 —— 契约 §4.5.7 唯一配额码
      if (err.status === 429) {
        if (err.quota) quota = err.quota
        renderQuota()
        toast('今日发帖额度已用完，明天再来', 'err')
      } else {
        toast(err.message, 'err')
      }
      submit.disabled = false
    }
  })
}

wireComposer()
load()
