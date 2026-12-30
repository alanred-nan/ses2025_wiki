// ============================================================================
// src/sql.js —— D1 查询小工具
//
// ⚠️ 为什么要这个文件：
//   D1（Cloudflare 的 SQLite）**每条语句最多绑定 100 个参数**（SQLITE_MAX_VARIABLE_NUMBER
//   被压到 100）。SQLite 本身允许 999，但 D1 收得更紧，超了就直接报：
//       D1_ERROR: too many SQL variables at offset N: SQLITE_ERROR
//   而 `WHERE id IN (?,?,?,…)` 的占位符数量 = 列表长度，于是「列表拉 100 条 + 再绑 1 个
//   当前用户 id」= 101 个参数 → 整条查询 500。
//
//   真实踩坑：GET /api/posts?limit=100 时非 admin / 已登录用户整页 500
//   （回复查询把 100 个 post_id + 1 个 user_id 一起绑上去）。
//
// 处置办法：**分块查询**。把 id 列表切成 ≤ 块大小的段，每段单独查，最后合并。
// ============================================================================

/**
 * D1 单条语句的参数上限。留一点余量给查询里另外绑的参数。
 * 取 90 而不是 100：调用方常还要额外绑 1~2 个（如当前用户 id）。
 */
export const MAX_BIND_PARAMS = 90

/**
 * 把 id 列表按块切开，每块不超过 maxSize。
 *
 * @param {number[]} ids
 * @param {number} [maxSize]
 * @returns {number[][]}
 */
export function chunkIds(ids, maxSize = MAX_BIND_PARAMS) {
  if (!Array.isArray(ids) || ids.length === 0) return []
  const size = Math.max(1, Math.min(maxSize, MAX_BIND_PARAMS))
  const out = []
  for (let i = 0; i < ids.length; i += size) {
    out.push(ids.slice(i, i + size))
  }
  return out
}

/**
 * SQL 里标记「此处放 IN 的占位符」的记号。
 *
 * ⚠️ 不能用 `${ids}`：调用方的 SQL 通常写在 JS 模板字符串里，
 *    `${ids}` 会被 **JavaScript 提前求值**（插成数组的字面量），
 *    根本到不了我们手里。纯字符串记号才安全。
 */
export const IDS_MARKER = '__IDS__'

/** SQL 里标记「此处放 VALUES 的占位组」的记号。 */
export const VALUES_MARKER = '__VALUES__'

/**
 * 分块执行 `WHERE <col> IN (?,?,…)` 查询，把各段结果合并。
 *
 * @param {object} env     Worker env（含 env.DB）
 * @param {string} sql     完整 SQL，**必须**含一个 `__IDS__` 占位标记
 * @param {number[]} ids   要 IN 的 id 列表
 * @param {object} [opts]
 * @param {any[]}  [opts.extraBinds=[]] 额外的绑定参数（追加在 ids 之后）
 * @returns {Promise<any[]>} 合并后的结果行
 */
export async function selectInChunks(env, sql, ids, { extraBinds = [] } = {}) {
  if (!Array.isArray(ids) || ids.length === 0) return []
  if (!sql.includes(IDS_MARKER)) {
    throw new Error('selectInChunks: SQL must contain the __IDS__ marker')
  }
  const rows = []
  for (const chunk of chunkIds(ids)) {
    const placeholders = chunk.map(() => '?').join(',')
    const statement = env.DB.prepare(sql.replaceAll(IDS_MARKER, placeholders))
    const { results } = await statement.bind(...chunk, ...extraBinds).all()
    rows.push(...(results ?? []))
  }
  return rows
}

/**
 * 分块执行批量 INSERT（每行若干个占位符）。
 *
 * 为什么要分块：每行 N 个占位符 → 总参数 = 行数 × N。
 * D1 上限 100 个参数，所以「每行 3 个」时最多只能一次插 33 行。
 *
 * @param {object} env
 * @param {string} sql        INSERT 语句，含 `__VALUES__` 标记
 * @param {any[][]} rows      每行一组绑定值
 * @param {number} [perRow=3] 每行占位符个数（用于生成占位符与切块）
 * @returns {Promise<void>}
 */
export async function insertRowsInChunks(env, sql, rows, perRow = 3) {
  if (!Array.isArray(rows) || rows.length === 0) return
  if (!sql.includes(VALUES_MARKER)) {
    throw new Error('insertRowsInChunks: SQL must contain the __VALUES__ marker')
  }
  const per = Math.max(1, perRow)
  const size = Math.max(1, Math.floor(MAX_BIND_PARAMS / per))
  const oneRow = `(${new Array(per).fill('?').join(', ')})`
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size)
    const values = chunk.map(() => oneRow).join(', ')
    const statement = env.DB.prepare(sql.replaceAll(VALUES_MARKER, values))
    await statement.bind(...chunk.flat()).run()
  }
}

/**
 * 分块执行 `WHERE <col> IN (?,?,…)` 并按目标列分组。
 *
 * @param {object} env
 * @param {string} sql          SQL 需含 `__IDS__`；每行须有 target 列与 user 列
 * @param {number[]} ids
 * @param {object} [opts]
 * @param {string} [opts.targetColumn='target_id']
 * @param {string} [opts.userColumn='user_id']
 * @param {any[]}  [opts.extraBinds=[]]
 * @returns {Promise<Map<number, number[]>>}
 */
export async function selectInChunksGrouped(
  env,
  sql,
  ids,
  { targetColumn = 'target_id', userColumn = 'user_id', extraBinds = [] } = {},
) {
  const rows = await selectInChunks(env, sql, ids, { extraBinds })
  const map = new Map()
  for (const row of rows) {
    const list = map.get(row[targetColumn]) ?? []
    list.push(row[userColumn])
    map.set(row[targetColumn], list)
  }
  return map
}
