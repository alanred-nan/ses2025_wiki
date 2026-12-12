// ============================================================================
// public/js/news.js —— 新闻页（契约 §4.2 GET /api/news）
//
// 匿名可读；列表内容由服务端按身份收窄 —— 前端**不做**任何可见性过滤，
// 也不应依赖它能「藏」内容（响应里根本没有 admin_only 数据）。
// ============================================================================

import { getUser, request } from './api.js'
import { el, emptyState, formatTime, loadingState, renderNav, toast } from './ui.js'

renderNav()

const listHost = document.getElementById('news-list')

function newsItem(n) {
  const user = getUser()
  const head = el('div', { class: 'item-head' }, [
    el('strong', { text: formatTime(n.time) }),
  ])
  if (n.location) head.append(el('span', { text: '·' }), el('span', { text: n.location }))
  head.append(
    el('span', { class: `tag tag-${n.visibility}`, text: n.visibility }),
    el('span', { class: 'muted', text: n.author_email }),
  )

  // 删除：仅在本人或 admin 时出现（服务端 guardOwnership 再校）
  const canDelete = user && (user.role === 'admin' || n.author_id === user.id)
  const item = el('article', { class: 'item' }, [
    head,
    el('div', { class: 'item-content', text: n.content }),
  ])

  if (canDelete) {
    const btn = el('button', { class: 'btn btn-ghost small', type: 'button', text: '删除' })
    btn.addEventListener('click', async () => {
      if (!confirm('确定删除这条新闻？此操作不可恢复。')) return
      btn.disabled = true
      try {
        await request(`/api/news/${n.id}`, { method: 'DELETE' })
        toast('已删除')
        item.remove()
      } catch (err) {
        toast(err.message, 'err')
        btn.disabled = false
      }
    })
    head.append(btn)
  }

  return item
}

async function load(page = 0) {
  const limit = 20
  listHost.replaceChildren(loadingState())
  try {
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

load(0)
