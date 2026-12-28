// ============================================================================
// public/js/home.js —— 首页：新闻列表 + 快速发布
//
// 契约：GET /api/news（匿名可读）、POST /api/news（co-creator+）
//
// 渲染纪律：新闻正文是用户可控内容，一律走 ui.js 的 el()/text()，
// 绝不 innerHTML。W4 才是 Markdown + DOMPurify 的阶段，此阶段纯文本。
// ============================================================================

import { getUser, request } from './api.js'
import {
  el,
  emptyState,
  loadingState,
  newsTimeText,
  nowDatetimeLocal,
  renderNav,
  timeModeSelect,
  toast,
  todayDate,
} from './ui.js'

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
  // 有自定义时间词条就显示词条，没有就按时间形态显示（精确时间戳 / 日期 / 区间）
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: newsTimeText(n) }),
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
    // 一次取全量可读列表（本年级量级很小）：用于首页最近新闻显示。
    const data = await request('/api/news?limit=100', { auth: false })
    if (data.news.length === 0) {
      listHost.replaceChildren(
        emptyState('暂无内容', getUser() ? { href: '#quick-post-form', label: '去发布第一条新闻' } : null),
      )
      return
    }
    listHost.replaceChildren(...data.news.slice(0, 10).map(newsItem))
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

  // 时间形态三种（契约 §4.2）：精确时间 / 精确到天 / 时间区间；
  // 时间词条在每种形态下都是选填（显示文本），不再是必填项。
  const modeSelect = timeModeSelect('exact')
  const timeInput = el('input', { type: 'datetime-local' })
  const dayInput = el('input', { type: 'date' })
  const rangeStartInput = el('input', { type: 'date' })
  const rangeEndInput = el('input', { type: 'date' })
  const timeLabelInput = el('input', {
    type: 'text',
    placeholder: '如：2019年春 / 初三上学期期中考（选填）',
    maxlength: String(TIME_LABEL_MAX),
  })
  const exactField = el('div', { class: 'field' }, [el('label', { text: '发生时间' }), timeInput])
  const dayField = el('div', { class: 'field' }, [el('label', { text: '哪一天' }), dayInput])
  const rangeField = el('div', { class: 'field' }, [
    el('label', { text: '时间区间' }),
    el('div', { class: 'range-inputs' }, [
      rangeStartInput,
      el('span', { class: 'muted', text: ' 至 ' }),
      rangeEndInput,
    ]),
    el('span', { class: 'muted small', text: ' 以区间头一天排序' }),
  ])
  const labelField = el('div', { class: 'field' }, [
    el('label', { text: '时间词条（选填）' }),
    timeLabelInput,
    el('span', { class: 'muted small', text: ' 有词条时列表显示词条，否则显示所选时间；最长 50 字' }),
  ])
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

  // 默认值：精确时间 = 现在；日期类 = 今天；区间结束 = 今天
  timeInput.value = nowDatetimeLocal()
  dayInput.value = todayDate()
  rangeStartInput.value = todayDate()
  rangeEndInput.value = todayDate()

  contentInput.addEventListener('input', () => {
    counter.textContent = `${contentInput.value.length} / ${CONTENT_MAX}`
  })

  const form = el('form', { class: 'card', id: 'quick-post-form' }, [
    el('div', { class: 'field' }, [el('label', { text: '时间方式' }), modeSelect]),
    exactField,
    dayField,
    rangeField,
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

  const applyMode = () => {
    const mode = modeSelect.value
    exactField.hidden = mode !== 'exact'
    dayField.hidden = mode !== 'day'
    rangeField.hidden = mode !== 'range'
  }
  modeSelect.addEventListener('change', applyMode)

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

    const mode = modeSelect.value
    const timeLabel = timeLabelInput.value.trim()
    if (timeLabel.length > TIME_LABEL_MAX) {
      contentError.textContent = `时间词条最长 ${TIME_LABEL_MAX} 字`
      timeLabelInput.setAttribute('aria-invalid', 'true')
      timeLabelInput.focus()
      return
    }

    // 按形态组装时间字段：
    //   exact → time 为 ISO（datetime-local 本地时间 → toISOString）；
    //   day   → time 为 'YYYY-MM-DD'；
    //   range → time 为区间头一天 'YYYY-MM-DD' + range_end 为区间最后一天。
    let timeBody
    if (mode === 'day') {
      if (!dayInput.value) {
        contentError.textContent = '请选择日期'
        dayInput.setAttribute('aria-invalid', 'true')
        return
      }
      timeBody = { time_mode: 'day', time: dayInput.value, range_end: null }
    } else if (mode === 'range') {
      const start = rangeStartInput.value
      const end = rangeEndInput.value
      if (!start || !end) {
        contentError.textContent = '请选择区间起止日期'
        return
      }
      if (end < start) {
        contentError.textContent = '区间结束日期不能早于开始日期'
        rangeEndInput.setAttribute('aria-invalid', 'true')
        return
      }
      timeBody = { time_mode: 'range', time: start, range_end: end }
    } else if (timeInput.value) {
      const parsed = new Date(timeInput.value)
      if (Number.isNaN(parsed.getTime())) {
        contentError.textContent = '时间格式不合法'
        return
      }
      timeBody = { time_mode: 'exact', time: parsed.toISOString(), range_end: null }
    } else {
      timeBody = { time_mode: 'exact', time: new Date().toISOString(), range_end: null }
    }

    submit.disabled = true
    submit.textContent = '提交中…'
    try {
      await request('/api/news', {
        method: 'POST',
        body: {
          ...timeBody,
          time_label: timeLabel || null,
          location: locInput.value.trim(),
          content,
          visibility: visSelect.value,
        },
      })
      toast('发布成功', 'ok')
      contentInput.value = ''
      locInput.value = ''
      timeLabelInput.value = ''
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
