// ============================================================================
// public/js/news.js —— 新闻页（契约 §4.2）
//
// 匿名可读；列表内容由服务端按身份收窄 —— 前端**不做**任何可见性过滤，
// 也不应依赖它能「藏」内容（响应里根本没有 admin_only 数据）。
//
// 编辑采用**内联**方式而非跳转编辑页：新闻没有 GET /api/news/:id
// （列表接口就是唯一的读路径），跳页还得先造一个详情端点。内联改动更小。
//
// 安全：所有用户内容一律经 el() 走 textContent —— 本文件不出现 innerHTML。
// ============================================================================

import { getUser, request } from './api.js'
import { el, emptyState, formatTime, loadingState, renderNav, toast } from './ui.js'

renderNav()

const listHost = document.getElementById('news-list')

const CONTENT_MAX = 5000
const LOCATION_MAX = 200
const TIME_LABEL_MAX = 50

/** ISO 字符串 → datetime-local 输入框要的 'YYYY-MM-DDTHH:MM'（本地时区）。 */
function toDatetimeLocal(iso) {
  const ms = Date.parse(String(iso ?? ''))
  if (Number.isNaN(ms)) return ''
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 只读视图的头部（时间 / 地点 / 可见性 / 作者）。 */
function buildHead(n, user, { onEdit, onDelete }) {
  // 有自定义时间词条就显示词条（「2019年春」「初三上学期期中考」），
  // 没有才显示精确时间戳 —— 词条才是作者想让人看到的那部分。
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: n.time_label ? n.time_label : formatTime(n.time) }),
  ])
  if (n.location) head.append(el('span', { text: '·' }), el('span', { text: n.location }))
  head.append(
    el('span', { class: `tag tag-${n.visibility}`, text: n.visibility }),
    el('span', { class: 'muted', text: n.author_nickname }),
  )

  // 编辑/删除都只在本人或 admin 时出现（服务端 guardOwnership 再校）
  const canWrite = user && (user.role === 'admin' || n.author_id === user.id)

  if (canWrite && onEdit) {
    const editBtn = el('button', {
      class: 'btn btn-ghost small',
      type: 'button',
      text: '编辑',
      onclick: onEdit,
    })
    head.append(editBtn)
  }

  if (canWrite && onDelete) {
    const btn = el('button', {
      class: 'btn btn-ghost small',
      type: 'button',
      text: '删除',
      onclick: onDelete,
    })
    head.append(btn)
  }

  return head
}

/** 可编辑表单：时间 / 地点 / 内容 / 可见性。新建与编辑共用。 */
function buildForm({ initial, submitText, onSubmit, onCancel }) {
  // 时间有两种形态（契约 §4.2）：
  //   - 精确时间：datetime-local，排序键也是它。
  //   - 自定义词条：自由文字（如「2019年春」），排序退化为录入时间。
  // 表单顶部用下拉二选一，选中哪种就只显示对应的输入框。
  const hasLabel = Boolean(initial.time_label)
  const modeSelect = el(
    'select',
    {},
    [
      el('option', { value: 'exact', text: '精确时间', selected: !hasLabel }),
      el('option', { value: 'label', text: '自定义词条', selected: hasLabel }),
    ],
  )

  const timeInput = el('input', {
    type: 'datetime-local',
    value: toDatetimeLocal(initial.time ?? new Date().toISOString()),
  })
  const labelInput = el('input', {
    type: 'text',
    maxlength: String(TIME_LABEL_MAX),
    placeholder: '如：2019年春 / 初三上学期期中考',
    value: initial.time_label ?? '',
  })

  const exactField = el('div', { class: 'field' }, [el('label', { text: '时间' }), timeInput])
  const labelField = el('div', { class: 'field' }, [
    el('label', { text: '时间词条' }),
    labelInput,
    el('span', { class: 'muted small', text: ' 词条最长 50 字；排序按录入时间' }),
  ])

  const applyMode = () => {
    const useLabel = modeSelect.value === 'label'
    exactField.hidden = useLabel
    labelField.hidden = !useLabel
  }
  modeSelect.addEventListener('change', applyMode)

  const locationInput = el('input', {
    type: 'text',
    maxlength: String(LOCATION_MAX),
    placeholder: '地点（可空）',
    value: initial.location ?? '',
  })
  const contentInput = el('textarea', {
    rows: '4',
    maxlength: String(CONTENT_MAX),
    placeholder: '发生了什么…',
  })
  contentInput.value = initial.content ?? ''

  const visSelect = el(
    'select',
    {},
    ['public', 'internal', 'admin_only'].map((v) =>
      el('option', { value: v, text: v, selected: v === (initial.visibility ?? 'public') }),
    ),
  )

  const counter = el('div', {
    class: 'counter',
    text: `${contentInput.value.length} / ${CONTENT_MAX}`,
  })
  contentInput.addEventListener('input', () => {
    counter.textContent = `${contentInput.value.length} / ${CONTENT_MAX}`
  })

  const errorBox = el('div', { class: 'field-error' })
  const submitBtn = el('button', { class: 'btn btn-primary', type: 'submit', text: submitText })
  const cancelBtn = el('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: '取消',
    onclick: onCancel,
  })

  const form = el('form', { class: 'card news-form' }, [
    el('div', { class: 'field' }, [el('label', { text: '时间方式' }), modeSelect]),
    exactField,
    labelField,
    el('div', { class: 'field' }, [el('label', { text: '地点' }), locationInput]),
    el('div', { class: 'field' }, [
      el('label', { text: '可见性' }),
      visSelect,
      el('span', { class: 'muted small', text: ' admin_only 只有管理员能设' }),
    ]),
    el('div', { class: 'field' }, [el('label', { text: '内容' }), contentInput, counter]),
    errorBox,
    el('div', { class: 'actions' }, [submitBtn, cancelBtn]),
  ])

  applyMode()

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    errorBox.textContent = ''

    const useLabel = modeSelect.value === 'label'
    const timeLabel = labelInput.value.trim()
    const rawTime = timeInput.value

    if (useLabel) {
      if (!timeLabel) {
        errorBox.textContent = '请输入时间词条'
        return
      }
      if (timeLabel.length > TIME_LABEL_MAX) {
        errorBox.textContent = `时间词条最长 ${TIME_LABEL_MAX} 字`
        return
      }
    } else if (!rawTime) {
      errorBox.textContent = '请选择时间'
      return
    }

    const content = contentInput.value.trim()
    if (!content) {
      errorBox.textContent = '内容不能为空'
      return
    }

    submitBtn.disabled = true
    submitBtn.textContent = '保存中…'
    try {
      await onSubmit({
        // 精确时间：datetime-local 给的是本地时间字符串，转成 ISO 交由服务端归一化。
        // 自定义词条：time 留空由服务端用录入时间兜底，time_label 存词条。
        ...(useLabel
          ? { time_label: timeLabel }
          : { time: new Date(rawTime).toISOString(), time_label: null }),
        location: locationInput.value.trim(),
        content,
        visibility: visSelect.value,
      })
    } catch (err) {
      errorBox.textContent = err.message ?? '保存失败'
      submitBtn.disabled = false
      submitBtn.textContent = submitText
    }
  })

  return form
}

/** 只读的一行新闻。 */
function newsItem(n) {
  const user = getUser()
  const item = el('article', { class: 'item' })
  item.dataset.newsId = String(n.id)

  const renderRead = () => {
    item.replaceChildren(
      buildHead(n, user, {
        onEdit: () => renderEdit(),
        onDelete: async () => {
          if (!confirm('确定删除这条新闻？此操作不可恢复。')) return
          try {
            await request(`/api/news/${n.id}`, { method: 'DELETE' })
            toast('已删除')
            item.remove()
          } catch (err) {
            toast(err.message, 'err')
          }
        },
      }),
      el('div', { class: 'item-content', text: n.content }),
    )
  }

  // 内联编辑：整条换成表单，服务端更新成功后回填并切回只读视图。
  const renderEdit = () => {
    const form = buildForm({
      initial: n,
      submitText: '保存',
      onSubmit: async (payload) => {
        const data = await request(`/api/news/${n.id}`, { method: 'PUT', body: payload })
        Object.assign(n, data.news) // 用服务端回读的值，不信本地拼的
        toast('已保存')
        renderRead()
      },
      onCancel: renderRead,
    })
    item.replaceChildren(form)
    // 光标放进内容框，改内容是最常见的编辑
    const ta = form.querySelector('textarea')
    if (ta) {
      ta.focus()
      ta.setSelectionRange(ta.value.length, ta.value.length)
    }
  }

  renderRead()
  return item
}

/** 顶部的「发新闻」表单（仅 co-creator+）。 */
function mountComposer() {
  const user = getUser()
  const canWrite = user && (user.role === 'co-creator' || user.role === 'admin')
  if (!canWrite) return

  const host = document.getElementById('news-composer')
  if (!host) return
  host.hidden = false

  let form
  const collapse = () => {
    form = buildForm({
      initial: { time: new Date().toISOString(), content: '', visibility: 'public' },
      submitText: '发布',
      onSubmit: async (payload) => {
        await request('/api/news', { method: 'POST', body: payload })
        toast('已发布')
        load(0)
      },
      onCancel: () => {
        host.replaceChildren(buildToggle())
      },
    })
    host.replaceChildren(el('h2', { text: '发一条新闻' }), form)
  }

  const buildToggle = () => {
    const btn = el('button', {
      class: 'btn btn-primary',
      type: 'button',
      text: '发新闻',
      onclick: collapse,
    })
    return el('div', { class: 'actions' }, [btn])
  }

  host.replaceChildren(buildToggle())
}

async function load(page = 0) {
  const limit = 20
  listHost.replaceChildren(loadingState())
  try {
    // auth: false：匿名也能读（带了 token 也不会更松，可见性由服务端按库中身份决定）
    const data = await request(`/api/news?limit=${limit}&offset=${page * limit}`, { auth: false })
    if (data.news.length === 0) {
      listHost.replaceChildren(emptyState('暂无内容'))
      return
    }
    const nodes = data.news.map(newsItem)

    // 分页条
    const totalPages = Math.max(1, Math.ceil(data.total / limit))
    if (totalPages > 1) {
      const pager = el('div', { class: 'item-head', style: 'justify-content:center;margin-top:8px' })
      const prev = el('button', { class: 'btn btn-ghost', type: 'button', text: '上一页' })
      const next = el('button', { class: 'btn btn-ghost', type: 'button', text: '下一页' })
      prev.disabled = page <= 0
      next.disabled = page >= totalPages - 1
      prev.addEventListener('click', () => load(page - 1))
      next.addEventListener('click', () => load(page + 1))
      pager.append(prev, el('span', { class: 'muted', text: ` ${page + 1} / ${totalPages} ` }), next)
      nodes.push(pager)
    }

    listHost.replaceChildren(...nodes)
  } catch (err) {
    listHost.replaceChildren(el('p', { class: 'muted', text: `加载失败：${err.message}` }))
    toast(err.message, 'err')
  }
}

mountComposer()
load(0)
