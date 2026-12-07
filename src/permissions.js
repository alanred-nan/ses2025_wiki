// 三种角色的权限声明 —— 全后端唯一的权限事实来源。
// 契约：docs/api-contract.md §1.1（角色）、§1.2（可见性）、§2.2（权限矩阵）、§2.3（SQL 收窄规则）
//
// W1 只「声明」，不挂路由；W2 的 requireAuth / requireAdmin / 归属校验全部从这里读，
// 避免权限规则散落在各个 handler 里。

export const ROLES = Object.freeze({
  ADMIN: 'admin',
  CO_CREATOR: 'co-creator',
  READ_ONLY: 'read-only',
})

export const ROLE_LIST = Object.freeze([ROLES.ADMIN, ROLES.CO_CREATOR, ROLES.READ_ONLY])

export const VISIBILITY = Object.freeze({
  PUBLIC: 'public',
  INTERNAL: 'internal',
  ADMIN_ONLY: 'admin_only',
})

export const VISIBILITY_LIST = Object.freeze([VISIBILITY.PUBLIC, VISIBILITY.INTERNAL, VISIBILITY.ADMIN_ONLY])

// 匿名访问统一用 null 表示（不是 role='guest'，避免多造一个角色）
export const ANONYMOUS = null

/**
 * 未知/非法角色一律降级为 read-only（Structure.md / 契约「未知角色降级」）。
 * DB 层已有 CHECK 兜底，这里再兜一层是为了兼容将来手工写库或旧 token。
 */
export function normalizeRole(role) {
  return ROLE_LIST.includes(role) ? role : ROLES.READ_ONLY
}

// ---------------------------------------------------------------------------
// 动作 → 能力声明
// ---------------------------------------------------------------------------
// scope 说明：
//   'own'  —— 仅对自己 author_id 的记录成立
//   'any'  —— 对任意记录成立
//   true   —— 无归属限制
export const ACTIONS = Object.freeze({
  READ_PUBLIC: 'read:public',
  READ_INTERNAL: 'read:internal',
  READ_ADMIN_ONLY: 'read:admin_only',
  CREATE_CONTENT: 'create:content',
  UPDATE_OWN: 'update:own',
  UPDATE_ANY: 'update:any',
  DELETE_CONTENT: 'delete:content',
  MANAGE_VISIBILITY: 'manage:visibility',
  MANAGE_ROLES: 'manage:roles',
  MANAGE_FEEDBACK: 'manage:feedback',
})

// 权限矩阵：action -> 每个身份的能力
// 身份键：'anonymous' | 'read-only' | 'co-creator' | 'admin'
export const PERMISSIONS = Object.freeze({
  [ACTIONS.READ_PUBLIC]: { anonymous: true, 'read-only': true, 'co-creator': true, admin: true },
  [ACTIONS.READ_INTERNAL]: { anonymous: false, 'read-only': true, 'co-creator': true, admin: true },
  [ACTIONS.READ_ADMIN_ONLY]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
  [ACTIONS.CREATE_CONTENT]: { anonymous: false, 'read-only': false, 'co-creator': true, admin: true },
  [ACTIONS.UPDATE_OWN]: { anonymous: false, 'read-only': false, 'co-creator': true, admin: true },
  [ACTIONS.UPDATE_ANY]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
  [ACTIONS.DELETE_CONTENT]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
  [ACTIONS.MANAGE_VISIBILITY]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
  [ACTIONS.MANAGE_ROLES]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
  [ACTIONS.MANAGE_FEEDBACK]: { anonymous: false, 'read-only': false, 'co-creator': false, admin: true },
})

/**
 * 判断某个身份能否执行某动作。
 * @param {string|null} role  null/undefined = 未登录
 * @param {string} action     动作键（见 ACTIONS）
 */
export function can(role, action) {
  const row = PERMISSIONS[action]
  if (!row) return false
  return row[role ?? 'anonymous'] === true
}

/**
 * 归属校验：能否修改/删除这条内容。
 * @param {string|null} role
 * @param {number|null} userId   当前登录用户 id
 * @param {number} authorId      记录的 author_id
 */
export function canModifyOwned(role, userId, authorId) {
  if (!userId) return false
  if (can(role, ACTIONS.UPDATE_ANY)) return true
  return can(role, ACTIONS.UPDATE_OWN) && Number(authorId) === Number(userId)
}

/**
 * SQL 层的可见性收窄（契约 §2.3）。必须在 SQL 里过滤，绝不能查全量再前端隐藏。
 * 返回 { clause, params }，clause 可安全拼进 WHERE（值一律走占位符）。
 * @param {string|null} role   null = 未登录
 * @param {string} [column]    可见性列名，默认 visibility
 */
export function visibilityFilter(role, column = 'visibility') {
  if (role === ROLES.ADMIN) return { clause: '1 = 1', params: [] }
  if (role === ROLES.CO_CREATOR || role === ROLES.READ_ONLY) {
    return { clause: `${column} IN (?, ?)`, params: [VISIBILITY.PUBLIC, VISIBILITY.INTERNAL] }
  }
  // 未登录 / 未知角色：只给 public
  return { clause: `${column} = ?`, params: [VISIBILITY.PUBLIC] }
}
