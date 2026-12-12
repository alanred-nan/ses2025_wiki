// ============================================================================
// public/js/account.js —— 我的账号：修改昵称（契约 §3.3）
//
// 昵称是**对外展示名**；邮箱只有本人与管理员能看到（契约 §3.3.1）。
// 所以本页同时展示邮箱，提醒用户「别人看到的是昵称」。
//
// 安全：所有用户内容一律经 el() 走 textContent —— 本文件不出现 innerHTML。
// ============================================================================

import { getUser, request, saveNicknameCache } from './api.js'
import { el, emptyState, formatTime, loadingState, renderNav, toast } from './ui.js'

const NICKNAME_MAX = 20

const deniedHost = document.getElementById('account-denied')
const panel = document.getElementById('account-panel')
const form = document.getElementById('nickname-form')
const input = document.getElementById('nickname-input')
const errorBox = document.getElementById('nickname-error')
const saveBtn = document.getElementById('nickname-save')
const infoHost = document.getElementById('account-info')

renderNav()

const user = getUser()

if (!user) {
  deniedHost.hidden = false
  deniedHost.append(emptyState('登录后可以修改昵称', { href: '/login', label: '去登录' }))
} else {
  panel.hidden = false
  loadAccount()
}

// ---------------------------------------------------------------------------
// 读取当前账号
// ---------------------------------------------------------------------------

async function loadAccount() {
  infoHost.replaceChildren(loadingState())
  try {
    const data = await request('/api/me')
    const me = data.user

    input.value = me.nickname ?? ''
    input.placeholder = `留空则显示：${me.display_name}`
    // 把服务端算好的展示名写进缓存，导航栏才能立刻显示昵称
    saveNicknameCache(me.display_name)

    infoHost.replaceChildren(
      el('div', { class: 'item' }, [
        el('div', { class: 'item-head' }, [
          el('span', { class: 'item-title', text: me.display_name }),
          el('span', { class: `tag tag-${me.role === 'admin' ? 'admin_only' : me.role === 'co-creator' ? 'internal' : 'public'}`, text: me.role }),
        ]),
        el('div', { class: 'item-foot' }, [
          el('span', { class: 'muted small', text: `邮箱（仅你与管理员可见）：${me.email}` }),
        ]),
        el('div', { class: 'item-foot' }, [
          el('span', { class: 'muted small', text: `注册于 ${formatTime(me.created_at)}` }),
        ]),
      ]),
    )
  } catch (err) {
    infoHost.replaceChildren(
      el('p', { class: 'muted', text: err.status === 401 ? '登录已过期，请重新登录' : (err.message ?? '加载失败') }),
    )
  }
}

// ---------------------------------------------------------------------------
// 保存昵称
// ---------------------------------------------------------------------------

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  errorBox.textContent = ''

  const raw = input.value.trim()
  if (raw.length > NICKNAME_MAX) {
    errorBox.textContent = `昵称最多 ${NICKNAME_MAX} 个字符`
    return
  }

  saveBtn.disabled = true
  saveBtn.textContent = '保存中…'
  try {
    const data = await request('/api/me', { method: 'PATCH', body: { nickname: raw } })
    const me = data.user
    input.value = me.nickname ?? ''
    saveNicknameCache(me.display_name)
    toast(raw.length > 0 ? '昵称已更新' : '已清除昵称，将显示邮箱前缀')
    // 页面顶部导航里的显示名也要跟着变
    renderNav()
    loadAccount()
  } catch (err) {
    errorBox.textContent =
      err.status === 401 ? '登录已过期，请重新登录' : (err.message ?? '保存失败')
  } finally {
    saveBtn.disabled = false
    saveBtn.textContent = '保存昵称'
  }
})
