// ============================================================================
// src/revisions.js —— 保存快照（W8）
//
// 目标：补上「后写覆盖丢内容」这个已知缺陷。每次成功保存前，把**旧内容**
// 存一条快照。只存不展示 —— 没有读接口，需要时用 SQL 直查
// （刻意不做一整套「历史版本」UI，那是 V2 的事）。
//
// 设计要点：
//   1. 存**旧内容**而非新内容：主表已是新版，再存一份新内容纯属冗余；
//      回看历史时真正想知道的是「改成这样之前是什么样」。
//   2. **不存可见性**：历史快照的可读范围应由**当前**可见性决定，
//      否则文章被收窄为 admin_only 后，旧快照反而能被读到 —— 那是漏洞。
//   3. author_id 记的是**执行编辑的人**（不是原作者）。排查「谁改坏了」
//      时这个信息才有用。
//   4. 快照写入**不应阻断主流程**：快照失败只记日志，保存照常成功。
//      宁可丢快照，也不能让用户白写的内容保存不了。
// ============================================================================

/**
 * 存一条快照。
 *
 * @param {object} env      Worker env（需 env.DB）
 * @param {object} params
 * @param {'news'|'biographies'|'events'} params.type
 * @param {number} params.contentId
 * @param {string|null} params.title    news 传 null
 * @param {string} params.content
 * @param {number} params.authorId      执行编辑的人
 * @returns {Promise<void>} 永不抛错
 */
export async function saveRevision(env, { type, contentId, title, content, authorId }) {
  try {
    await env.DB.prepare(
      `INSERT INTO revisions (type, content_id, title, content, author_id)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(type, contentId, title ?? null, content, authorId)
      .run()
  } catch (err) {
    // 快照失败不能拖垮保存：用户的内容比历史记录更重要。
    console.error('[saveRevision] failed, save proceeds', { type, contentId, err })
  }
}

/**
 * 从主表读出**旧完整内容**并存为快照。
 *
 * 为什么不直接拿 guardOwnership 返回的 row 来存：那个 row 只查了
 * `id / author_id / visibility` 三个列（归属校验只需要这些），**没有 content**。
 * 拿它去 bind 会得到 `D1_TYPE_ERROR: Type 'undefined' not supported`，
 * 快照静默失败（已在本地真实踩到）。所以快照必须自己回查一次完整行。
 *
 * 表名只能经 CONTENT_TYPES 白名单传入，不接受调用方拼字符串。
 *
 * @param {object} env
 * @param {'news'|'biographies'|'events'} type
 * @param {number} contentId
 * @param {number} authorId 执行编辑/删除的人
 * @returns {Promise<void>} 永不抛错
 */
export async function snapshotBeforeWrite(env, type, contentId, authorId) {
  // 延迟 import 会造成循环依赖风险，这里直接内置映射（与 rbac.CONTENT_TYPES 保持一致）。
  const TABLES = {
    news: 'news_events',
    biographies: 'biographies',
    events: 'event_records',
  }
  const table = TABLES[type]
  if (!table) {
    console.error('[snapshotBeforeWrite] unknown type', { type })
    return
  }

  try {
    // news 表没有 title 列，统一用 NULL 占位保持快照形状一致
    const selectSql =
      type === 'news'
        ? 'SELECT content FROM news_events WHERE id = ?'
        : `SELECT title, content FROM ${table} WHERE id = ?`

    const row = await env.DB.prepare(selectSql).bind(contentId).first()
    if (!row) return // 目标已不存在（并发删除），没什么可存的

    await saveRevision(env, {
      type,
      contentId,
      title: type === 'news' ? null : row.title,
      content: row.content,
      authorId,
    })
  } catch (err) {
    console.error('[snapshotBeforeWrite] failed, save proceeds', { type, contentId, err })
  }
}
