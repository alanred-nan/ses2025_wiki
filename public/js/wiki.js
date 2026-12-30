// ============================================================================
// public/js/wiki.js —— 纪传 / 编年 两个栏目的共用逻辑
//
// 契约：docs/api-contract.md §4.3
//
// 两个栏目结构完全对称，只差 path / 键名 / 文案，用配置区分。
// 页面通过 <body data-wiki="biographies"> 告诉本脚本当前是哪个栏目。
//
// 权限口径：按钮显示与否只是 UI（getUser 来自 JWT 载荷，不可信）；
// 真正的判断在服务端。前端**不**依赖自己藏住了按钮。
// ============================================================================

import { getUser, request } from './api.js'
import { el, emptyState, formatTime, loadingState, renderNav, toast } from './ui.js'
import { renderMarkdown } from './markdown.js'

const WIKIS = {
  biographies: { listKey: 'biographies', itemKey: 'biography', path: 'biographies', label: '纪传', unit: '篇' },
  events: { listKey: 'events', itemKey: 'event', path: 'events', label: '编年', unit: '条' },
}

const kind = document.body.dataset.wiki
const cfg = WIKIS[kind]
if (!cfg) throw new Error(`unknown wiki kind: ${kind}`)

renderNav()

const root = document.getElementById('wiki-root')
const user = getUser()
const canWrite = user && (user.role === 'co-creator' || user.role === 'admin')

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

// Cloudflare Assets 是**纯静态**托管：/biographies/123 这种子路径没有对应文件，
// 会直接 404。所以用 query string 表达路由（无需服务器端重写）：
//   /biographies           → 列表
//   /biographies?new=1     → 新建
//   /biographies?id=123    → 详情
//   /biographies?id=123&edit=1 → 编辑
function parseRoute() {
  const q = new URLSearchParams(location.search)
  if (q.get('new')) return { view: 'new' }
  const rawId = q.get('id')
  if (rawId && /^\d+$/.test(rawId)) {
    return { view: 'detail', id: Number(rawId), edit: Boolean(q.get('edit')) }
  }
  return { view: 'list' }
}

function go(path) {
  location.href = path
}

// ---------------------------------------------------------------------------
// 列表
// ---------------------------------------------------------------------------

async function renderList() {
  // V1.4：纪传页顶部加外链 —— 详细的纪传在独立站 ses2025_wiki.bkyjx.top
  const externalLink = kind === 'biographies'
    ? el('a', {
        class: 'muted small',
        href: 'https://ses2025_wiki.bkyjx.top',
        target: '_blank',
        rel: 'noopener noreferrer',
        text: '详细纪传 → ses2025_wiki.bkyjx.top',
      })
    : null

  root.replaceChildren(
    el('div', { class: 'list-head' }, [
      el('h1', { text: cfg.label }),
      canWrite
        ? el('a', { class: 'btn', href: `/${cfg.path}?new=1`, text: `新建${cfg.label}` })
        : el('span', {}),
    ]),
    ...(externalLink ? [el('p', { class: 'ext-link-row' }, [externalLink])] : []),
    loadingState(),
  )

  const listHost = root.lastElementChild
  try {
    const data = await request(`/api/${cfg.path}?limit=50`)
    const items = data[cfg.listKey]
    if (items.length === 0) {
      listHost.replaceWith(
        emptyState(`暂无内容`, canWrite ? { href: `/${cfg.path}?new=1`, label: `去创建第一条${cfg.label}` } : null),
      )
      return
    }
    const nodes = items.map((doc) =>
      el('article', { class: 'item' }, [
        el('div', { class: 'item-head' }, [
          el('a', { class: 'item-title', href: `/${cfg.path}?id=${doc.id}`, text: doc.title }),
          el('span', { class: `tag tag-${doc.visibility}`, text: doc.visibility }),
        ]),
        el('div', { class: 'muted small', text: `更新于 ${formatTime(doc.updated_at)} · ${doc.author_nickname}` }),
      ]),
    )
    listHost.replaceWith(el('div', { class: 'list list-cols' }, nodes))
  } catch (err) {
    listHost.replaceWith(el('p', { class: 'muted', text: `加载失败：${err.message}` }))
  }
}

// ---------------------------------------------------------------------------
// 新建 / 编辑（同一套表单）
// ---------------------------------------------------------------------------

const TITLE_MAX = 200
const CONTENT_MAX = 100000

/**
 * @param {{id?:number, title?:string, content?:string, visibility?:string}} initial
 */
function renderEditor(initial) {
  const isEdit = typeof initial.id === 'number'
  const currentVisibility = initial.visibility ?? 'public'
  const canSetAdminOnly = user?.role === 'admin'

  const titleInput = el('input', { type: 'text', maxlength: String(TITLE_MAX), value: initial.title ?? '' })
  const contentInput = el('textarea', { rows: '18', maxlength: String(CONTENT_MAX), spellcheck: 'false' })
  contentInput.value = initial.content ?? ''

  const visSelect = el('select', {})
  const visOptions = [
    ['public', 'public —— 所有人可见'],
    ['internal', 'internal —— 仅登录用户'],
    // 非 admin 不提供 admin_only：服务端也会拒绝（契约 §4.3 最小权限收口）
    ...(canSetAdminOnly ? [['admin_only', 'admin_only —— 仅管理员']] : []),
  ]
  for (const [value, label] of visOptions) {
    visSelect.append(el('option', { value, text: label }))
  }
  // 若原文是 admin_only 但当前用户不是 admin（理论上普通用户读不到），兜底为 public
  visSelect.value = visOptions.some(([v]) => v === currentVisibility) ? currentVisibility : 'public'

  // 预览容器必须同时带 md-body：Markdown 元素的排版样式（h1/p/blockquote/ul…）
  // 全部挂在 .md-body 下，只写 md-preview 的话里面的标签会套上浏览器默认样式，
  // 看起来像“渲染错了”（标题偏小、段落无间距、引用无色条）。
  const preview = el('div', { class: 'md-preview md-body' })
  const renderPreview = () => renderMarkdown(preview, contentInput.value)
  renderPreview()
  contentInput.addEventListener('input', renderPreview)

  const titleError = el('div', { class: 'field-error' })
  const contentError = el('div', { class: 'field-error' })
  const counter = el('div', { class: 'counter', text: `${contentInput.value.length} / ${CONTENT_MAX}` })
  contentInput.addEventListener('input', () => {
    counter.textContent = `${contentInput.value.length} / ${CONTENT_MAX}`
  })

  const submit = el('button', { class: 'btn', type: 'submit', text: isEdit ? '保存' : '创建' })
  const cancel = el('a', { class: 'btn btn-ghost', href: isEdit ? `/${cfg.path}?id=${initial.id}` : `/${cfg.path}`, text: '取消' })

  const form = el('form', { class: 'card' }, [
    el('h1', { text: isEdit ? `编辑${cfg.label}` : `新建${cfg.label}` }),
    el('div', { class: 'field' }, [el('label', { text: '标题' }), titleInput, titleError]),
    el('div', { class: 'field' }, [el('label', { text: '可见性' }), visSelect]),
    el('div', { class: 'editor-split' }, [
      el('div', { class: 'field' }, [el('label', { text: '正文（Markdown）' }), contentInput, contentError, counter]),
      el('div', { class: 'field' }, [el('label', { text: '预览' }), preview]),
    ]),
    el('div', { class: 'actions' }, [submit, cancel]),
  ])

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    titleError.textContent = ''
    contentError.textContent = ''
    titleInput.setAttribute('aria-invalid', 'false')

    const title = titleInput.value.trim()
    if (!title) {
      titleError.textContent = '标题不能为空'
      titleInput.setAttribute('aria-invalid', 'true')
      titleInput.focus()
      return
    }

    // 保存前二次确认：缓解「整篇覆盖丢内容」（Implementation.md W4 ⚪）
    if (isEdit) {
      const ok = window.confirm('保存将覆盖整篇文章，确定继续吗？')
      if (!ok) return
    }

    submit.disabled = true
    submit.textContent = '提交中…'
    try {
      const body = { title, content: contentInput.value, visibility: visSelect.value }
      const data = await request(isEdit ? `/api/${cfg.path}/${initial.id}` : `/api/${cfg.path}`, {
        method: isEdit ? 'PUT' : 'POST',
        body,
      })
      const doc = data[cfg.itemKey]
      toast(isEdit ? '已保存' : '已创建', 'ok')
      go(`/${cfg.path}?id=${doc.id}`)
    } catch (err) {
      toast(err.message, 'err')
      if (err.status === 403) contentError.textContent = err.message
    } finally {
      submit.disabled = false
      submit.textContent = isEdit ? '保存' : '创建'
    }
  })

  root.replaceChildren(form)
}

// ---------------------------------------------------------------------------
// 详情
// ---------------------------------------------------------------------------

async function renderDetail(id) {
  root.replaceChildren(loadingState())
  let doc
  try {
    const data = await request(`/api/${cfg.path}/${id}`)
    doc = data[cfg.itemKey]
  } catch (err) {
    // 404 同时覆盖「不存在」与「无权查看」—— 两者在前端表现一致
    root.replaceChildren(
      err.status === 404
        ? emptyState('内容不存在或你没有权限查看')
        : el('p', { class: 'muted', text: `加载失败：${err.message}` }),
    )
    return
  }

  const canEdit = user && (user.role === 'admin' || (user.role === 'co-creator' && doc.author_id === user.id))

  // 删除：与编辑同权限（本人或 admin），服务端 guardOwnership 再校一次
  const delBtn = el('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: '删除',
  })
  delBtn.addEventListener('click', async () => {
    // 不可逆操作的二次确认（契约 W8 前的临时兜底：无 revisions 快照）
    if (!confirm(`确定删除《${doc.title}》？此操作不可恢复。`)) return
    delBtn.disabled = true
    try {
      await request(`/api/${cfg.path}/${doc.id}`, { method: 'DELETE' })
      toast('已删除')
      location.href = `/${cfg.path}`
    } catch (err) {
      toast(err.message, 'err')
      delBtn.disabled = false
    }
  })

  const head = el('div', { class: 'doc-head' }, [
    el('h1', { text: doc.title }),
    el('div', { class: 'item-head' }, [
      el('span', { class: `tag tag-${doc.visibility}`, text: doc.visibility }),
      el('span', { class: 'muted small', text: `${doc.author_nickname} · 更新于 ${formatTime(doc.updated_at)}` }),
      canEdit
        ? el('a', { class: 'btn btn-ghost', href: `/${cfg.path}?id=${doc.id}&edit=1`, text: '编辑' })
        : el('span', {}),
      canEdit ? delBtn : el('span', {}),
    ]),
  ])

  const body = el('article', { class: 'card md-body' })
  // 唯一的 HTML 注入点：已经 DOMPurify 净化
  renderMarkdown(body, doc.content)

  root.replaceChildren(
    el('p', {}, [el('a', { href: `/${cfg.path}`, text: `← 返回${cfg.label}列表` })]),
    head,
    body,
  )
}

// ---------------------------------------------------------------------------
// 分发
// ---------------------------------------------------------------------------

const route = parseRoute()
if (route.view === 'list') {
  renderList()
} else if (route.view === 'new') {
  if (!canWrite) {
    root.replaceChildren(emptyState('你没有发布权限，请联系管理员升级角色'))
  } else {
    renderEditor({})
  }
} else if (route.view === 'detail') {
  if (route.edit) {
    if (!canWrite) {
      root.replaceChildren(emptyState('你没有编辑权限'))
    } else {
      request(`/api/${cfg.path}/${route.id}`)
        .then((data) => renderEditor(data[cfg.itemKey]))
        .catch((err) => {
          root.replaceChildren(emptyState(err.status === 404 ? '内容不存在或你没有权限查看' : err.message))
        })
    }
  } else {
    renderDetail(route.id)
  }
}
