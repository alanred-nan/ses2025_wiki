// ============================================================================
// public/js/home.js —— 首页：新闻列表 + 快速发布
//
// 契约：GET /api/news（匿名可读）、POST /api/news（co-creator+）
//
// 渲染纪律：新闻正文是用户可控内容，一律走 ui.js 的 el()/text()，
// 绝不 innerHTML。W4 才是 Markdown + DOMPurify 的阶段，此阶段纯文本。
// ============================================================================

import { getUser, request } from './api.js'
import { el, emptyState, formatTime, loadingState, renderNav, toast } from './ui.js'

renderNav()

const listHost = document.getElementById('news-list')
const postHost = document.getElementById('quick-post')

const CONTENT_MAX = 5000
const LOCATION_MAX = 200
const TIME_LABEL_MAX = 50

// ---------------------------------------------------------------------------
// 列表
// ---------------------------------------------------------------------------

function newsItem(n) {
  // 有自定义时间词条就显示词条，没有才显示精确时间戳
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: n.time_label ? n.time_label : formatTime(n.time) }),
  ])
  if (n.location) {
    head.append(el('span', { text: '·' }), el('span', { text: n.location }))
  }
  head.append(
    el('span', { class: `tag tag-${n.visibility}`, text: n.visibility }),
    el('span', { class: 'muted', text: n.author_nickname }),
  )
  return el('article', { class: 'item' }, [head, el('div', { class: 'item-content', text: n.content })])
}

async function loadNews() {
  listHost.replaceChildren(loadingState())
  try {
    const data = await request('/api/news?limit=10', { auth: false })
    if (data.news.length === 0) {
      listHost.replaceChildren(
        emptyState('暂无内容', getUser() ? { href: '#quick-post-form', label: '去发布第一条新闻' } : null),
      )
      return
    }
    listHost.replaceChildren(...data.news.map(newsItem))
  } catch (err) {
    listHost.replaceChildren(el('p', { class: 'muted', text: `加载失败：${err.message}` }))
  }
}

// ---------------------------------------------------------------------------
// 快速发布（仅 co-creator+ 显示；显示与否只是 UI，服务端仍会校验）
// ---------------------------------------------------------------------------

function renderQuickPost() {
  const user = getUser()
  if (!user) {
    postHost.replaceChildren(
      el('div', { class: 'card' }, [
        el('p', { class: 'muted', text: '登录后即可发布新闻。' }),
        el('a', { class: 'btn', href: '/login', text: '去登录' }),
      ]),
    )
    return
  }
  if (user.role === 'read-only') {
    postHost.replaceChildren(
      el('div', { class: 'card' }, [
        el('p', { class: 'muted', text: '当前为只读账号，如需发布请联系管理员升级角色。' }),
      ]),
    )
    return
  }

  // 时间两种形态（契约 §4.2）：精确时间 / 自定义词条（如「2019年春」）
  const modeSelect = el('select', {}, [
    el('option', { value: 'exact', text: '精确时间' }),
    el('option', { value: 'label', text: '自定义词条' }),
  ])
  const timeInput = el('input', { type: 'datetime-local' })
  const timeLabelInput = el('input', {
    type: 'text',
    placeholder: '如：2019年春 / 初三上学期期中考',
    maxlength: String(TIME_LABEL_MAX),
  })
  const exactField = el('div', { class: 'field' }, [el('label', { text: '发生时间' }), timeInput])
  const labelField = el('div', { class: 'field' }, [
    el('label', { text: '时间词条' }),
    timeLabelInput,
    el('span', { class: 'muted small', text: ' 词条最长 50 字；排序按录入时间' }),
  ])
  const applyMode = () => {
    const useLabel = modeSelect.value === 'label'
    exactField.hidden = useLabel
    labelField.hidden = !useLabel
  }
  modeSelect.addEventListener('change', applyMode)

  const locInput = el('input', { type: 'text', placeholder: '地点（可留空）', maxlength: String(LOCATION_MAX) })
  const contentInput = el('textarea', { rows: '4', placeholder: '发生了什么？', maxlength: String(CONTENT_MAX) })
  const visSelect = el('select', {}, [
    el('option', { value: 'public', text: 'public —— 所有人可见' }),
    el('option', { value: 'internal', text: 'internal —— 仅登录用户' }),
    ...(user.role === 'admin'
      ? [el('option', { value: 'admin_only', text: 'admin_only —— 仅管理员' })]
      : []),
  ])
  const counter = el('div', { class: 'counter', text: `0 / ${CONTENT_MAX}` })
  const contentError = el('div', { class: 'field-error' })
  const submit = el('button', { class: 'btn', type: 'submit', text: '发布' })

  // 默认填当前时间（datetime-local 需要本地时区的 YYYY-MM-DDTHH:MM）
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  timeInput.value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`

  contentInput.addEventListener('input', () => {
    counter.textContent = `${contentInput.value.length} / ${CONTENT_MAX}`
  })

  const form = el('form', { class: 'card', id: 'quick-post-form' }, [
    el('div', { class: 'field' }, [el('label', { text: '时间方式' }), modeSelect]),
    exactField,
    labelField,
    el('div', { class: 'field' }, [el('label', { text: '地点' }), locInput]),
    el('div', { class: 'field' }, [
      el('label', { text: '内容' }),
      contentInput,
      contentError,
      counter,
    ]),
    el('div', { class: 'field' }, [el('label', { text: '可见性' }), visSelect]),
    submit,
  ])

  applyMode()

  form.addEventListener('submit', async (event) => {
    event.preventDefault()

    contentError.textContent = ''
    contentInput.setAttribute('aria-invalid', 'false')

    const content = contentInput.value.trim()
    if (content.length === 0) {
      contentError.textContent = '内容不能为空'
      contentInput.setAttribute('aria-invalid', 'true')
      contentInput.focus()
      return
    }

    // datetime-local → ISO 8601（new Date() 按本地时区解释，toISOString 归一为 UTC）
    // 自定义词条模式：time 留空，服务端用录入时间兜底，time_label 存词条。
    const useLabel = modeSelect.value === 'label'
    let time
    let timeLabel = null
    if (useLabel) {
      timeLabel = timeLabelInput.value.trim()
      if (!timeLabel) {
        contentError.textContent = '请输入时间词条'
        timeLabelInput.setAttribute('aria-invalid', 'true')
        timeLabelInput.focus()
        return
      }
      time = new Date().toISOString()
    } else if (timeInput.value) {
      const parsed = new Date(timeInput.value)
      if (Number.isNaN(parsed.getTime())) {
        contentError.textContent = '时间格式不合法'
        return
      }
      time = parsed.toISOString()
    } else {
      time = new Date().toISOString()
    }

    submit.disabled = true
    submit.textContent = '提交中…'
    try {
      await request('/api/news', {
        method: 'POST',
        body: {
          time,
          time_label: timeLabel,
          location: locInput.value.trim(),
          content,
          visibility: visSelect.value,
        },
      })
      toast('发布成功', 'ok')
      contentInput.value = ''
      locInput.value = ''
      counter.textContent = `0 / ${CONTENT_MAX}`
      await loadNews()
    } catch (err) {
      // 失败保留用户输入（设计文档「表单校验」）
      toast(err.message, 'err')
      if (err.status === 401) {
        setTimeout(() => (location.href = '/login'), 800)
      }
    } finally {
      submit.disabled = false
      submit.textContent = '发布'
    }
  })

  postHost.replaceChildren(form)
}

loadNews()
renderQuickPost()
