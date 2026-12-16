// ============================================================================
// src/admin.js —— 管理端点（仅 admin）
//
// 依据：docs/api-contract.md §4.1 / §4.1.1
//
// 挂载方式：**整段挂载** `/api/admin/*`（Implementation.md W2「必做」），
// 而不是逐条路由加守卫 —— 漏挂一条就是一个越权入口，这是本项目最危险的
// 失败模式（Implementation.md §5 风险表）。整段挂载后，将来在这里新增
// 任何路由都天然受保护，忘记加卫也不会有问题。
// ============================================================================

import { Hono } from 'hono'
import { ROLES, normalizeRole, requireAdmin } from './auth.js'

export const adminRoutes = new Hono()

// 整段挂载：/api/admin/* 下所有路由先过 requireAdmin（未登录 401 / 非 admin 403）
adminRoutes.use('*', requireAdmin)

const fail = (c, status, code, message) => c.json({ error: { code, message } }, status)

const toPublicUser = (row) => ({
  id: row.id,
  username: row.username,
  role: normalizeRole(row.role),
  created_at: row.created_at,
})

async function readJsonBody(c) {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// GET /api/admin/users?limit=&offset= —— 用户列表（契约 §4.1）
// ---------------------------------------------------------------------------

adminRoutes.get('/users', async (c) => {
  const rawLimit = c.req.query('limit')
  const rawOffset = c.req.query('offset')
  let limit = 20
  let offset = 0
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) {
      return fail(c, 400, 'VALIDATION_ERROR', 'limit must be a non-negative integer')
    }
    limit = Math.min(100, Math.max(1, Number(rawLimit)))
  }
  if (rawOffset !== undefined) {
    if (!/^\d+$/.test(rawOffset)) {
      return fail(c, 400, 'VALIDATION_ERROR', 'offset must be a non-negative integer')
    }
    offset = Number(rawOffset)
  }

  const total = await c.env.DB.prepare('SELECT count(*) AS n FROM users').first()
  const { results } = await c.env.DB.prepare(
    `SELECT id, username, role, created_at FROM users
      ORDER BY id ASC LIMIT ? OFFSET ?`,
  )
    .bind(limit, offset)
    .all()

  return c.json({ users: results.map(toPublicUser), total: Number(total?.n ?? 0) })
})

// ---------------------------------------------------------------------------
// PATCH /api/admin/users/:id/role —— 修改用户角色（契约 §4.1）
// ---------------------------------------------------------------------------

adminRoutes.patch('/users/:id/role', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) {
    return fail(c, 400, 'VALIDATION_ERROR', 'Invalid user id')
  }

  const body = await readJsonBody(c)
  if (!body) return fail(c, 400, 'VALIDATION_ERROR', 'Request body must be a JSON object')

  // 角色枚举封闭校验：非法值 → 400（不静默降级，否则管理员以为改成功了）
  if (typeof body.role !== 'string' || !ROLES.includes(body.role)) {
    return fail(c, 400, 'VALIDATION_ERROR', `role must be one of: ${ROLES.join(', ')}`)
  }
  const nextRole = body.role

  // 目标用户必须存在 → 否则 404（先查，才能区分 404 与 409）
  const target = await c.env.DB.prepare('SELECT id, username, role FROM users WHERE id = ?')
    .bind(id)
    .first()
  if (!target) return fail(c, 404, 'NOT_FOUND', 'User not found')

  // 「拒绝降级最后一个 admin」—— 必须原子判定。
  //
  // 为什么不能「先 count 再 update」：两个并发请求都想降级当时仅存的
  // 两个 admin，各自 count 得到 2（都认为"还剩一个"），于是双双成功，
  // 系统再无 admin，权限体系死锁（没人能再调这个接口把人升回去）。
  //
  // 把保护条件写进 WHERE，单条语句完成判断 + 更新：
  //   - role 已经是非 admin：随便改（含把 read-only 提升为 admin）
  //   - 要改成 admin：放行
  //   - 当前是 admin 且要降级：仅当库里 admin 数量 > 1 才放行
  //
  // token_version + 1（W8）：让该用户手上所有旧 token 立即失效。
  // 只在**角色真正变化**时递增（role <> ?1），否则同一角色重复提交
  // 会把用户无谓地踢下线。
  const result = await c.env.DB.prepare(
    `UPDATE users SET role = ?1,
            token_version = token_version + CASE WHEN role <> ?1 THEN 1 ELSE 0 END
      WHERE id = ?2
        AND (role <> 'admin' OR ?1 = 'admin'
             OR (SELECT count(*) FROM users WHERE role = 'admin') > 1)`,
  )
    .bind(nextRole, id)
    .run()

  if (!result?.meta?.changes) {
    // 走到这里说明目标存在但被保护条件拦下 —— 即「降级最后一个 admin」
    return fail(c, 409, 'CONFLICT', 'Cannot demote the last admin')
  }

  const updated = await c.env.DB.prepare(
    'SELECT id, username, role, created_at FROM users WHERE id = ?',
  )
    .bind(id)
    .first()

  return c.json({ user: toPublicUser(updated) })
})
