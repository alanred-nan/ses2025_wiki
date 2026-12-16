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
import {
  el,
  emptyState,
  loadingState,
  newsTimeMode,
  newsTimeText,
  renderNav,
  timeModeSelect,
  toast,
  toDateInput,
  todayDate,
} from './ui.js'

renderNav()

const listHost = document.getElementById('news-list')

const CONTENT_MAX = 5000
const LOCATION_MAX = 200
const TIME_LABEL_MAX = 50

/**
 * 新闻的插入位置下拉：把「放到第 X 位」换算成 sort_position 的选项值。
 *
 * 排序规则（契约 §4.2，迁移 0009 起）：sort_position 为数字的排在前、按位置 ASC；
 * 其余按 time DESC, id DESC（服务端给的顺序即是）。0 = 置顶（最前）；
 * k = 插到第 k 条未定位新闻之后。任何形态的新闻都可以指定位置。
 *
 * @param {Array<{id:number, time_label?:string|null, sort_position?:number|null, time?:string, time_mode?:string, range_end?:string|null}>} news
 *        服务端按当前排序规则返回的**全部**可读新闻（不含正在编辑的这条）
 */
function positionOptions(news, current) {
  const others = news.filter((n) => n.id !== current.id)
  const options = [{ value: 0, label: '置顶（最前）' }]

  let rank = 0
  for (const n of others) {
    if (typeof n.sort_position === 'number') continue
    rank++
    const text = newsTimeText(n)
    options.push({ value: rank, label: `在第 ${rank} 条（${text}）之后` })
  }

  return options
}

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
  // 有自定义时间词条就显示词条，否则按时间形态显示（精确时间戳 / 日期 / 区间）
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: newsTimeText(n) }),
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

/** 可编辑表单：时间 / 地点 / 内容 / 可见性 / 排序位置。新建与编辑共用。 */
function buildForm({ initial, submitText, onSubmit, onCancel, allNews = [] }) {
  // 时间三种形态（契约 §4.2，迁移 0010）：
  //   - 精确时间（exact）：datetime-local，排序键就是它。
  //   - 精确到天（day）：date，服务端归一为当天 00:00:00 UTC。
  //   - 时间区间（range）：起止两个 date，**以区间头一天排序**，range_end 只用于展示。
  // 时间词条（time_label）在每种形态下都是选填的显示文本。
  const initialMode = newsTimeMode(initial)
  const modeSelect = timeModeSelect(initialMode)

  const timeInput = el('input', {
    type: 'datetime-local',
    value: toDatetimeLocal(initial.time ?? new Date().toISOString()),
  })
  const dayInput = el('input', {
    type: 'date',
    value: toDateInput(initial.time ?? new Date().toISOString()) || todayDate(),
  })
  const rangeStartInput = el('input', {
    type: 'date',
    value: toDateInput(initial.time ?? new Date().toISOString()) || todayDate(),
  })
  const rangeEndInput = el('input', {
    type: 'date',
    value: initial.range_end ? toDateInput(initial.range_end) : todayDate(),
  })
  const labelInput = el('input', {
    type: 'text',
    maxlength: String(TIME_LABEL_MAX),
    placeholder: '如：2019年春 / 初三上学期期中考（选填）',
    value: initial.time_label ?? '',
  })

  // 插入位置（所有形态可用）：决定这条新闻排在列表哪一位。
  // 选项是「置顶（最前）」与「在第 k 条（时间）之后」。
  const options = positionOptions(allNews, initial)
  const posSelect = el('select', {}, options.map((o) =>
    el('option', {
      value: String(o.value),
      text: o.label,
    }),
  ))
  // 已保存的位置不在选项里（数值超出当前条数）时补一个让它能显示并可选
  if (initial.sort_position !== null && initial.sort_position !== undefined && !options.some((o) => o.value === initial.sort_position)) {
    posSelect.append(el('option', { value: String(initial.sort_position), text: `当前的位置（第 ${initial.sort_position} 位）` }))
  }
  // 选中当前已保存的位置（没有保存的默认选第一个「置顶」）
  const savedPos = initial.sort_position ?? options[0].value
  if (String(savedPos) !== String(posSelect.value)) posSelect.value = String(savedPos)

  const exactField = el('div', { class: 'field' }, [el('label', { text: '时间' }), timeInput])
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
    labelInput,
    el('span', { class: 'muted small', text: ' 有词条时列表显示词条，否则显示所选时间；最长 50 字' }),
  ])
  const posField = el('div', { class: 'field' }, [
    el('label', { text: '插入位置（选填）' }),
    posSelect,
    el('span', { class: 'muted small', text: ' 选择这条新闻在列表中的位置；默认按时间排序' }),
  ])

  const applyMode = () => {
    const mode = modeSelect.value
    exactField.hidden = mode !== 'exact'
    dayField.hidden = mode !== 'day'
    rangeField.hidden = mode !== 'range'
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
    dayField,
    rangeField,
    labelField,
    posField,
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

    const mode = modeSelect.value
    const timeLabel = labelInput.value.trim()

    if (timeLabel.length > TIME_LABEL_MAX) {
      errorBox.textContent = `时间词条最长 ${TIME_LABEL_MAX} 字`
      return
    }

    // 按形态组装时间字段（与 home.js 的发布表单同一套规则）
    let timeBody
    if (mode === 'day') {
      if (!dayInput.value) {
        errorBox.textContent = '请选择日期'
        return
      }
      timeBody = { time_mode: 'day', time: dayInput.value, range_end: null }
    } else if (mode === 'range') {
      if (!rangeStartInput.value || !rangeEndInput.value) {
        errorBox.textContent = '请选择区间起止日期'
        return
      }
      if (rangeEndInput.value < rangeStartInput.value) {
        errorBox.textContent = '区间结束日期不能早于开始日期'
        return
      }
      timeBody = { time_mode: 'range', time: rangeStartInput.value, range_end: rangeEndInput.value }
    } else {
      if (!timeInput.value) {
        errorBox.textContent = '请选择时间'
        return
      }
      const parsed = new Date(timeInput.value)
      if (Number.isNaN(parsed.getTime())) {
        errorBox.textContent = '时间格式不合法'
        return
      }
      timeBody = { time_mode: 'exact', time: parsed.toISOString(), range_end: null }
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
        ...timeBody,
        time_label: timeLabel || null,
        sort_position: Number(posSelect.value),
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
      allNews: currentNews,
      onSubmit: async (payload) => {
        const data = await request(`/api/news/${n.id}`, { method: 'PUT', body: payload })
        Object.assign(n, data.news)
        toast('已保存')
        // 位置/时间变了，列表顺序可能变化；重拉一次，让「第 X 位」的选项描述也刷新
        await load(0)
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
      allNews: currentNews,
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

let currentNews = []

async function load(page = 0) {
  const limit = 20
  listHost.replaceChildren(loadingState())
  try {
    // 位置下拉要「第 X 位」，所以顺带取全量可读列表（本年级量级很小，一次拉完）。
    // 分页显示仍然每页 20 条：全量拿到后本地切片。
    const data = await request(`/api/news?limit=100&offset=0`, { auth: false })
    currentNews = data.news
    const all = data.news
    const start = page * limit
    const pageNews = all.slice(start, start + limit)
    if (pageNews.length === 0) {
      listHost.replaceChildren(emptyState('暂无内容'))
      return
    }
    const nodes = pageNews.map(newsItem)

    // 分页条
    const totalPages = Math.max(1, Math.ceil(all.length / limit))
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
