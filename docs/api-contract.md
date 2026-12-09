# API 契约（class-history）

> 本文档是 A（后端）/ B（前端）之间的**唯一接口事实来源**。
> 变更流程：**先改本文档 → 群里 @ 对方 → 再改代码**。契约未更新不算完成（Implementation.md §1.3 / §6.2）。
>
> 版本：v1.0（W1 定稿）· 最后更新：W1

---

## 0. 环境备忘

| 项 | 结论 | 记录时间 |
|---|---|---|
| 域名 `alanredclx.top` NS 是否托管在 Cloudflare | ✅ **已托管**。NS = `roman.ns.cloudflare.com`、`grannbo.ns.cloudflare.com`；A 记录已解析到 Cloudflare 边缘 IP（`172.67.149.157` / `104.21.29.187`），即已开代理。**无需改 NS，W5 可直接绑自定义域** | W1 |
| Cloudflare 账号 / 2FA | ⏳ `wrangler whoami` 显示未登录 → 待 A 执行 `npx wrangler login` 并开启 2FA | W1 |
| D1 数据库名 / `database_id` | `class-history` / ⏳ **仅本地库已跑通**（`schema.sql` + 种子 admin 已执行）；远程库待 `npx wrangler login` + `npm run db:create` 后回填 `wrangler.toml`，**W5 前必须完成** | W1 |
| Worker 名 | `class-history`（前端 Assets 与 API 同域） | W1 |
| Wrangler 版本 | `4.171.0`（已固定在 `package.json`） | W1 |

> 复查命令：`nslookup -type=NS alanredclx.top`（Windows）/ `dig +short NS alanredclx.top`（Linux/macOS）。

---

## 1. 全局约定

| 项 | 约定 |
|---|---|
| Base path | `/api` |
| Content-Type | 请求 / 响应均为 `application/json; charset=utf-8` |
| 认证 | `Authorization: Bearer <jwt>`（HS256） |
| 时间格式 | ISO 8601 UTC 字符串，如 `2025-01-01T00:00:00Z`；由 D1 `datetime('now')` 产生，**存储与时区无关，前端展示时本地化** |
| 字段命名 | **`snake_case`**，与 D1 列名完全一致（前端不做驼峰映射） |
| 域 | 前端与 API 同域，前端一律用相对路径 `/api/...`，**无 CORS 配置** |
| 未知字段 | 服务端**忽略**请求中的未知字段（如 `role`），不报错；响应中不含未定义字段 |

### 1.1 角色标识（**拼写定死，勿改**）

```
admin | co-creater | read-only
```

- 共创者统一写作 **`co-creater`**（沿 Structure.md §4.2 / §5.1 的既有拼写）。注意 Structure.md §4.1 表格里有一处写成 `co-creator`，**属于文档笔误，以 `co-creater` 为准**。
- 数据库 `CHECK` 约束、JWT `role`、前端判断、测试用例**全部使用 `co-creater`**。拼错即 W2 权限体系整体失效。

### 1.2 可见性枚举

```
public | internal | admin_only
```

读取收窄规则（**必须在 SQL 层过滤**，见 Structure.md §7.3）：

| 身份 | 可见集合 |
|---|---|
| 未登录 | `public` |
| `read-only` / `co-creater` | `public` + `internal` |
| `admin` | 不过滤 |

写接口收到 `visibility` 的默认值为 `public`；**仅 `admin` 可把内容设为 `admin_only` 或修改已有内容的 `visibility`**（V1.1 `PATCH /api/content/:type/:id/visibility`）。

---

## 2. 统一错误格式

所有非 2xx 响应体形状固定：

```json
{ "error": { "code": "UNAUTHORIZED", "message": "Invalid email or password" } }
```

- `code` 枚举（**封闭集合**）：`VALIDATION_ERROR` | `UNAUTHORIZED` | `FORBIDDEN` | `NOT_FOUND` | `CONFLICT` | `INTERNAL_ERROR`
- `message` 仅供人读，**前端不得依赖其内容做分支**，一律按 `code` + HTTP 状态码分支。
- 兜底：未捕获异常 → `500 INTERNAL_ERROR`，`message` 固定 `"Server error"`（不回显堆栈）；未匹配路由 → `404 NOT_FOUND`。

### 2.1 状态码语义

| 状态码 | code | 语义 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 请求体/参数不合法（缺字段、格式错、枚举值非法） |
| 401 | `UNAUTHORIZED` | 未登录 / token 缺失、过期、签名不合法 / 登录凭据错误 / token 对应用户已不存在 |
| 403 | `FORBIDDEN` | **已登录但越权**（角色不足、非本人内容） |
| 404 | `NOT_FOUND` | 资源不存在或**对当前身份不可见**（优先 404，避免信息泄露） |
| 409 | `CONFLICT` | 唯一性冲突（如邮箱已注册） |
| 500 | `INTERNAL_ERROR` | 服务端错误 |

> 规则：**没登录 → 401；登录了但没权限 → 403；看不到/不存在 → 404。** 前端遇到 401 清 token 并跳登录页。

---

## 3. W1 端点（T5 已实现，已按本文档逐条 curl 验收）

> 验收记录见 §8。全部用例通过：注册 201 / 重复 409 / 密码过短 400 / 登录 200 / 无 token 401 / 篡改 token 401 / 过期 401 / 邮箱不存在与密码错响应完全一致 / 种子 admin `role=admin` / 未知路由 404。

### 3.1 `POST /api/signup` — 注册

- 鉴权：否
- 请求：

```json
{ "email": "a@b.com", "password": "pass12345" }
```

| 字段 | 规则 |
|---|---|
| `email` | 必填，字符串，含 `@` 且长度 ≤ 254，服务端统一 `trim()` + **转小写**后存储/比较 |
| `password` | 必填，字符串，**长度 ≥ 8** |

- 成功 `201`：

```json
{
  "user": { "id": 2, "email": "a@b.com", "role": "read-only", "created_at": "2025-01-01T00:00:00Z" }
}
```

- 失败：`400 VALIDATION_ERROR`（邮箱格式非法 / 密码 < 8 位）｜`409 CONFLICT`（邮箱已存在，`message: "Email already exists"`）
- **硬性约定**：
  - 注册默认角色**固定 `read-only`**，请求体里的 `role` 一律**忽略**（防自我提权）。
  - **不返回 token**（注册与登录分离；前端注册成功后显式调一次 `/api/login`）。

### 3.2 `POST /api/login` — 登录

- 鉴权：否
- 请求：

```json
{ "email": "a@b.com", "password": "pass12345" }
```

- 成功 `200`：

```json
{
  "token": "<jwt>",
  "user": { "id": 2, "email": "a@b.com", "role": "read-only" }
}
```

- 失败：`400 VALIDATION_ERROR`（字段缺失/类型错）｜`401 UNAUTHORIZED`
  - **邮箱不存在与密码错误返回完全相同的响应**：`401` + `{ "code": "UNAUTHORIZED", "message": "Invalid email or password" }`（防账号枚举）。

### 3.3 `GET /api/me` — 当前用户

- 鉴权：**是**
- 请求：无 body
- 成功 `200`：

```json
{ "user": { "id": 2, "email": "a@b.com", "role": "read-only", "created_at": "2025-01-01T00:00:00Z" } }
```

- 失败：`401 UNAUTHORIZED`
  - 缺 `Authorization` / 非 `Bearer` scheme / 签名不合法 / `exp` 过期 / **token 中的用户 id 在 D1 中已不存在** → 全部 `401`（用户不存在**不是** 404，不把内部状态暴露成资源语义）。
- 约定：**必须回查 D1 `users` 表**再用库里的 `role` 返回，不只信 JWT 载荷（预期用户角色被 admin 改过时，以库为准）。

### 3.4 `GET /api/health` — 探活（非业务接口，仅供联调/监控）

- 鉴权：否 · 成功 `200`：`{ "ok": true, "ts": "2025-01-01T00:00:00Z" }`

### 3.5 JWT 载荷（W1 形态）

```json
{ "sub": 2, "email": "a@b.com", "role": "read-only", "iat": 1700000000, "exp": 1700086400 }
```

| 字段 | 说明 |
|---|---|
| `sub` | 用户 id（数字） |
| `email` / `role` | 签发时的快照 |
| `iat` / `exp` | 秒级时间戳；有效期 **24h**（`exp - iat = 86400`） |
| 存储 | 前端存 `localStorage.token` |

已知局限（记录在案，不在 W1 修）：`role` 是快照，降权后旧 token 仍带旧角色；无 refresh token、无登出黑名单、无 `token_version` → **W8 收口**。因此**后续所有需要权限的接口都必须回查 D1 的角色**，JWT 里的 `role` 只用于日志与前端 UI 隐藏。

---

## 4. W2–W4 端点占位（只定形状，不实现）

> 写这些是为了让 A/B 提前对齐字段名，避免 W2 一动手就改契约。**W1 不写任何业务逻辑。**

### 4.1 W2：用户角色

#### `PATCH /api/admin/users/:id/role`

- 鉴权：**是 + `admin`**
- 请求：`{ "role": "co-creater" }`（`admin` | `co-creater` | `read-only`）
- 成功 `200`：`{ "user": { "id": 3, "email": "c@d.com", "role": "co-creater", "created_at": "..." } }`
- 失败：`400 VALIDATION_ERROR`（角色枚举非法）｜`401`｜`403`（非 admin）｜`404`（用户不存在）｜`409`（拒绝降级最后一个 admin）
- 附带：`GET /api/admin/users?limit=&offset=`（admin）→ `{ "users": [...], "total": 12 }`

> ⚠️ W2 前必须确认：`role` 是否随 `PATCH` 变更而作废旧 token？W1 结论 = **不作废**（无 `token_version`），因此权限判断一律以 D1 为准。

### 4.2 W3：新闻（结构化一行一记录）

| 方法 | 路径 | 鉴权 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/api/news?limit=5&offset=0` | 否（按可见性收窄） | — | `{ "news": [ NewsItem ], "total": 37 }` |
| POST | `/api/news` | 是 + `co-creater`/`admin` | `{ "time": "...", "location": "", "content": "...", "visibility": "public" }` | `201 { "news": NewsItem }` |

```json
// NewsItem
{ "id": 1, "time": "2025-01-01T00:00:00Z", "location": "教室", "content": "...",
  "author_id": 2, "author_email": "a@b.com", "visibility": "public", "created_at": "..." }
```

- `author_id` **由服务端从 JWT 取，忽略请求体中的同名字段**。
- `content` 上限 5000 字符；`time` 必须是 ISO 8601；`location` 可空。
- 失败：`400`｜`401`｜`403`（`read-only` 尝试写入）｜`500`。

### 4.3 W4：传记 / 事件记录（整篇 Markdown，PUT 全覆盖）

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/biographies?limit=&offset=` | 否（按可见性收窄） | `{ "biographies": [ MarkdownDoc ], "total": n }` |
| GET | `/api/biographies/:id` | 否（不可见 → 404） | `{ "biography": MarkdownDoc }` |
| POST | `/api/biographies` | 是 + `co-creater`/`admin` | `201 { "biography": MarkdownDoc }`，请求 `{ "title", "content" }` |
| PUT | `/api/biographies/:id` | 是 + 归属校验（本人或 admin） | `200 { "biography": MarkdownDoc }`，请求 `{ "title", "content" }` |
| GET | `/api/events`、`/api/events/:id` | 同传记 | 键名分别为 `events` / `event` |
| POST | `/api/events`、`PUT /api/events/:id` | 同传记 | `{ "title", "content" }` |

```json
// MarkdownDoc（传记与事件记录同形）
{ "id": 1, "title": "张三", "content": "# Markdown ...",
  "author_id": 2, "author_email": "a@b.com", "visibility": "public",
  "created_at": "...", "updated_at": "..." }
```

- **PUT 整篇覆盖**，不做字段级 patch；服务端在 `UPDATE` 时手写 `updated_at = datetime('now')`（W1 决策，不用触发器）。
- `content` 上限 100000 字符（超限 `400`）；`title` 1–200 字符。
- 失败：`400`｜`401`｜`403`（非本人且非 admin）｜`404`（不存在或不可见）。

### 4.4 V1.1 占位（W6+）

| 方法 | 路径 | 鉴权 |
|---|---|---|
| PATCH | `/api/content/:type/:id/visibility`（`type` ∈ `news` \| `biographies` \| `events`） | 仅 `admin`，请求 `{ "visibility": "internal" }` |
| DELETE | `/api/:type/:id`（同 `type` 枚举） | 仅 `admin`，成功 `204` |
| POST | `/api/feedback` | 是（`co-creater`/`admin`），`{ "content": "..." }` → `201 { "feedback": {...} }` |
| GET | `/api/feedback?status=open` | 仅 `admin` → `{ "feedbacks": [...], "total": n }` |
| PATCH | `/api/feedback/:id` | 仅 `admin`，`{ "status": "done" }` |

---

## 5. 分页 / 过滤约定

| 参数 | 类型 | 默认 | 约束 |
|---|---|---|---|
| `limit` | int | `20` | 1–100（超出 → 截断为 100，不报错） |
| `offset` | int | `0` | ≥ 0 |

- 列表响应统一带 `total`（当前身份可见的总数，用于前端分页），列表键名见各端点（`news` / `biographies` / `events` / `users` / `feedbacks`）。
- 非法数值（`limit=abc`、负数）→ `400 VALIDATION_ERROR`。
- 排序默认：`created_at DESC, id DESC`。
- W1 的 `/api/me`、`/api/signup`、`/api/login` 不分页。

---

## 6. 前端（`public/js/api.js`）约定

```js
export async function request(path, { method = 'GET', body, auth = true } = {})
// 失败时 throw { status, code, message }；401 自动 clearToken() 并可跳登录页
export function saveToken(token)   // localStorage.token
export function getToken()
export function clearToken()
export function getUser()          // 仅解析 JWT payload → { id, email, role }，仅供 UI 隐藏按钮
```

- `getUser()` 的结果**绝不是访问控制**（Structure.md §8.3）；真正的判断永远在服务端。
- token **不得**放进 URL / query string / 日志。

---

## 7. 待补 / 未决事项

| # | 事项 | 状态 |
|---|---|---|
| 1 | `co-creater` 拼写 | ✅ 已定死（见 §1.1） |
| 2 | `author_id` / `visibility` 是否 `NOT NULL` | ✅ 是（W1 空库，见 `schema.sql`） |
| 3 | 注册是否直接返回 token | ✅ 否（见 §3.1） |
| 4 | role 变更是否作废旧 token | ✅ 不作废（W8 用 `token_version` 收口） |
| 5 | 种子 admin 的具体导入方式（SQL + 预计算哈希） | ✅ 已定：`node scripts/seed-admin.mjs` 打印 SQL，或 `node scripts/seed-admin.mjs --run --local` 直接执行；哈希与 API 共用 `src/auth.js` 的 `hashPassword()`，幂等 `ON CONFLICT DO NOTHING` |

---

## 8. W1 验收记录

环境：本地 `wrangler dev`（`class-history` 本地 D1，JWT_SECRET 走 `.dev.vars`）。

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 1 | `POST /api/signup` 新邮箱 | `201`，`role = read-only` | ✅ 201 |
| 2 | `POST /api/signup` 邮箱大小写混写 `T1@Example.com` | 存为 `t1@example.com`（trim + 转小写） | ✅ |
| 3 | `POST /api/signup` 带 `role: "admin"` | 忽略，仍为 `read-only` | ✅（防自我提权） |
| 4 | `POST /api/signup` 重复邮箱 | `409 CONFLICT` | ✅ |
| 5 | `POST /api/signup` 密码 < 8 | `400 VALIDATION_ERROR` | ✅ |
| 6 | `POST /api/signup` 邮箱非法 / body 非 JSON | `400` | ✅ |
| 7 | `POST /api/login` 正确凭据 | `200` + `token` + `user` | ✅ |
| 8 | `GET /api/me` 带 token | `200`，回查 D1 | ✅ |
| 9 | `GET /api/me` 无 token / 无 Bearer 前缀 | `401 UNAUTHORIZED` | ✅ |
| 10 | `GET /api/me` 篡改签名末位 | `401` | ✅ |
| 11 | `GET /api/me` 换 `JWT_SECRET` 签的 token | `401` | ✅ |
| 12 | `GET /api/me` 过期 token | `401` | ✅ |
| 13 | `GET /api/me` 合法签名但用户已删除 | `401`（非 404） | ✅ `"User not found"` |
| 14 | `POST /api/login` 密码错 vs 邮箱不存在 | 两响应**完全一致**（防枚举） | ✅ 字节级一致 |
| 15 | 种子 admin 登录后 `/api/me` | `role = admin` | ✅ |
| 16 | 未知路由 | `404 NOT_FOUND` | ✅ |

未覆盖（W2 范围，W1 明确不做）：`getVisibilityFilter`、`guardOwnership`。
