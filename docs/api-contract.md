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
admin | co-creator | read-only
```

- 共创者统一写作 **`co-creator`**（带连字符）；全仓（契约、数据库 `CHECK`、代码、文档）均用此拼写。
- ⚠️ **历史拼写**：V1 早期曾用 `co-creater`（无连字符），已于项目内全量替换为 `co-creator`。若看到旧资料或旧数据库里有 `co-creater`，**属于待迁移的遗留值**，不是合法角色。
- 数据库 `CHECK` 约束、JWT `role`、前端判断、测试用例**全部使用 `co-creator`**。拼错即 W2 权限体系整体失效。

### 1.2 可见性枚举

```
public | internal | admin_only
```

读取收窄规则（**必须在 SQL 层过滤**，见 Structure.md §7.3）：

| 身份 | 可见集合 |
|---|---|
| 未登录 | `public` |
| `read-only` / `co-creator` | `public` + `internal` |
| `admin` | 不过滤 |

写接口收到 `visibility` 的默认值为 `public`；**仅 `admin` 可把内容设为 `admin_only` 或修改已有内容的 `visibility`**（V1.1 `PATCH /api/content/:type/:id/visibility`）。

---

## 2. 统一错误格式

所有非 2xx 响应体形状固定：

```json
{ "error": { "code": "UNAUTHORIZED", "message": "Invalid username or password" } }
```

- `code` 枚举（**封闭集合**）：`VALIDATION_ERROR` | `UNAUTHORIZED` | `FORBIDDEN` | `NOT_FOUND` | `CONFLICT` | `TOO_MANY_REQUESTS` | `INTERNAL_ERROR`
- `message` 仅供人读，**前端不得依赖其内容做分支**，一律按 `code` + HTTP 状态码分支。
- 兜底：未捕获异常 → `500 INTERNAL_ERROR`，`message` 固定 `"Server error"`（不回显堆栈）；未匹配路由 → `404 NOT_FOUND`。

### 2.1 状态码语义

| 状态码 | code | 语义 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 请求体/参数不合法（缺字段、格式错、枚举值非法） |
| 401 | `UNAUTHORIZED` | 未登录 / token 缺失、过期、签名不合法 / 登录凭据错误 / token 对应用户已不存在 |
| 403 | `FORBIDDEN` | **已登录但越权**（角色不足、非本人内容） |
| 404 | `NOT_FOUND` | 资源不存在或**对当前身份不可见**（优先 404，避免信息泄露） |
| 409 | `CONFLICT` | 唯一性冲突（如用户名已注册） |
| 429 | `TOO_MANY_REQUESTS` | 触达业务配额（目前仅讨论区的每日发帖上限，见 §4.5） |
| 500 | `INTERNAL_ERROR` | 服务端错误 |

> 规则：**没登录 → 401；登录了但没权限 → 403；看不到/不存在 → 404。** 前端遇到 401 清 token 并跳登录页。

---

## 3. W1 端点（T5 已实现，已按本文档逐条 curl 验收）

> 验收记录见 §8。全部用例通过：注册 201 / 重复 409 / 密码过短 400 / 登录 200 / 无 token 401 / 篡改 token 401 / 过期 401 / 用户名不存在与密码错响应完全一致 / 种子 admin `role=admin` / 未知路由 404。

### 3.1 `POST /api/signup` — 注册

- 鉴权：否
- 请求：

```json
{ "username": "alice", "password": "pass12345" }
```

| 字段 | 规则 |
|---|---|
| `username` | 必填，字符串，`trim()` 后长度 3–32，仅允许字母、数字、下划线 `_`、连字符 `-`、点 `.`（正则 `/^[\p{L}\p{N}_.-]+$/u`）；**大小写不敏感**（`COLLATE NOCASE`），但保留原始大小写存储 |
| `password` | 必填，字符串，**长度 ≥ 8** |

- 成功 `201`：

```json
{
  "user": { "id": 2, "username": "alice", "role": "read-only", "created_at": "2025-01-01T00:00:00Z" }
}
```

- 失败：`400 VALIDATION_ERROR`（用户名格式非法 / 密码 < 8 位）｜`409 CONFLICT`（用户名已存在，`message: "Username already exists"`）
- **硬性约定**：
  - 注册默认角色**固定 `read-only`**，请求体里的 `role` 一律**忽略**（防自我提权）。
  - **不返回 token**（注册与登录分离；前端注册成功后显式调一次 `/api/login`）。

### 3.2 `POST /api/login` — 登录

- 鉴权：否
- 请求：

```json
{ "username": "alice", "password": "pass12345" }
```

- 成功 `200`：

```json
{
  "token": "<jwt>",
  "user": { "id": 2, "username": "alice", "role": "read-only" }
}
```

- 失败：`400 VALIDATION_ERROR`（字段缺失/类型错）｜`401 UNAUTHORIZED`
  - **用户名不存在与密码错误返回完全相同的响应**：`401` + `{ "code": "UNAUTHORIZED", "message": "Invalid username or password" }`（防账号枚举）。

### 3.3 `GET /api/me` — 当前用户

- 鉴权：**是**
- 请求：无 body
- 成功 `200`：

```json
{ "user": { "id": 2, "username": "alice", "nickname": "小明", "role": "read-only", "created_at": "2025-01-01T00:00:00Z" } }
```

- 失败：`401 UNAUTHORIZED`
  - 缺 `Authorization` / 非 `Bearer` scheme / 签名不合法 / `exp` 过期 / **token 中的用户 id 在 D1 中已不存在** → 全部 `401`（用户不存在**不是** 404，不把内部状态暴露成资源语义）。
- 约定：**必须回查 D1 `users` 表**再用库里的 `role` 返回，不只信 JWT 载荷（预期用户角色被 admin 改过时，以库为准）。

#### `PATCH /api/me` —— 修改自己的昵称（已实现）

| 项 | 约定 |
|---|---|
| 鉴权 | **是**（只能改自己的，不接受 `:id`） |
| 请求 | `{ "nickname": "小明" }` |
| 成功 | `200 { "user": { ... } }`（形状同 `GET /api/me`） |
| 校验 | `trim()` 后 1–20 字符；空串 = **清除昵称**（回退为用户名）；超限或非字符串 → `400` |
| 唯一性 | **不要求唯一** —— 班级场景重名很正常 |
| 失败 | `400`\|`401` |

### 3.3.1 作者展示字段

> **背景**：登录方式从邮箱改为用户名后，`users` 表不再有 `email` 列。
> 此前所有列表接口返回的 `author_email` 已**彻底移除** ——
> 用户名本身就是展示名的兜底，不需要再暴露一个联系字段。

作者展示一律用 `author_nickname`：

```json
// 作者字段（所有身份看到的都一样）
{ "author_id": 3, "author_nickname": "小明" }
```

- 昵称为空时，`author_nickname` 回退为**用户名**（如 `alice`）。
  这是推导出来的，不是存的 —— 用户以后设了昵称就自然变。
- 讨论区、新闻、纪传、编年、反馈、管理页的用户列表全部适用。
- **不再有 `author_email` 字段**：迁移到用户名登录后，邮箱已从数据模型中删除，
  `author_email` 在所有接口响应中不再出现（无论请求者身份）。
- **管理页的用户列表**（`GET /api/admin/users`）返回 `username` 而非 `email`。

### 3.4 `GET /api/health` — 探活（非业务接口，仅供联调/监控）

- 鉴权：否 · 成功 `200`：`{ "ok": true, "ts": "2025-01-01T00:00:00Z" }`

### 3.5 JWT 载荷（W1 形态）

```json
{ "sub": 2, "username": "alice", "role": "read-only", "iat": 1700000000, "exp": 1700086400 }
```

| 字段 | 说明 |
|---|---|
| `sub` | 用户 id（数字） |
| `username` / `role` | 签发时的快照 |
| `iat` / `exp` | 秒级时间戳；有效期 **24h**（`exp - iat = 86400`） |
| 存储 | 前端存 `localStorage.token` |

**已知局限 → W8 已收口**：`token_version`（见下）。W1 的原始局限是「`role` 是快照，降权后旧 token 仍带旧角色；无 refresh token、无登出黑名单」；W8 加入 `token_version` 后，**角色变更时旧 token 立即作废（下一次请求即 401）**。但仍需注意：为兼容升级前的存量 token，「所有需要权限的接口回查 D1 角色」这条规则**保留不变**，JWT 里的 `role` 仍只用于日志与前端 UI 隐藏。

### 3.6 `token_version`（W8）

| 项 | 约定 |
|---|---|
| 存储 | `users.token_version INTEGER NOT NULL DEFAULT 0` |
| 载荷 | JWT 带 `tv` 字段；签发时取库中当前值。旧 token 无 `tv` → 按 `0` 处理 |
| 递增时机 | **仅当角色真正变化**（`role <> 新值`）时 +1；重复提交相同角色不递增 |
| 校验 | `loadCurrentUser` 比对 `tv` 与库值，不一致 → 返回 `null` → 调用方一律 `401` |
| 效果 | 降权/提权都使旧 token 失效，鉴权窗口从「24h」缩到「下一次请求」 |
| 为何不改密码也失效 | 改密码走同一机制时可在改密码处一并 +1（当前无改密码端点） |
| **行为变更** | W8 前：降权后旧 token 仍可用，仅**权限**按库中角色收窄（写操作 `403`、可见性收窄）。W8 后：旧 token 直接 `401`，需重新登录 |

> 为何选 401 而非继续用 403：token 已被作废就不该继续被当作「已登录但无权」，否则前端会停在登录态、反复收到 403 却不知道需要重新登录。401 会触发 `api.js` 的 `clearToken()`，语义一致。
> **升级影响**：存量用户 `token_version = 0`，旧 token 无 `tv` 也按 0 算 → **升级不会踢掉所有在线用户**，只有被改过角色的人才会失效。

---

## 4. W2–W4 端点占位（只定形状，不实现）

> 写这些是为了让 A/B 提前对齐字段名，避免 W2 一动手就改契约。**W1 不写任何业务逻辑。**

### 4.1 W2：用户角色

#### `PATCH /api/admin/users/:id/role`

- 鉴权：**是 + `admin`**
- 请求：`{ "role": "co-creator" }`（`admin` | `co-creator` | `read-only`）
- 成功 `200`：`{ "user": { "id": 3, "username": "carol", "role": "co-creator", "created_at": "..." } }`
- 失败：`400 VALIDATION_ERROR`（角色枚举非法）｜`401`｜`403`（非 admin）｜`404`（用户不存在）｜`409`（拒绝降级最后一个 admin）
- 附带：`GET /api/admin/users?limit=&offset=`（admin）→ `{ "users": [...], "total": 12 }`

**「拒绝降级最后一个 admin」的具体判定**：

- 被改的用户`当前是 `admin`，且新角色**不是** `admin`，且库中 `admin` 总数 **≤ 1** → `409 CONFLICT`，`message: "Cannot demote the last admin"`。
- 必须用**一条原子语句**判定（`UPDATE ... WHERE role <> 'admin' OR (SELECT count(*) FROM users WHERE role='admin') > 1`），禁止「先查后改」——两个请求同时降级最后两个 admin 会双双成功，系统再无 admin。
- `changes === 0` 且目标用户存在 → 说明被上述条件拦截 → `409`。

> ⚠️ `role` 变更**不作废旧 token**（无 `token_version`）。因此权限判断一律**以 D1 为准**，JWT 里的 `role` 只用于前端 UI 隐藏与日志。

#### 4.1.1 RBAC 中间件语义（W2 实现，供 W3/W4 复用）

| 工具 | 签名 | 语义 |
|---|---|---|
| `ROLE_LEVEL` | `{ 'read-only': 1, 'co-creator': 2, admin: 3 }` | 角色等级，用于「至少某级别」判断 |
| `normalizeRole(raw)` | `string → role` | 未知/缺失/非字符串 → **降级为 `read-only`**（不抛错）。数据库有 `CHECK` 兜底，但旧数据或外部写入仍可能绕过，故代码层也兜底 |
| `requireAuth` | 中间件 | 无合法 token → `401` |
| `requireAdmin` | 中间件 | 未登录 → `401`；已登录非 admin → `403` |
| `getVisibilityFilter(user)` | → `{ sql, params }` | 未登录 → `visibility = 'public'`；登录非 admin → `visibility IN ('public','internal')`；admin → `1=1`（不过滤）。**必须在 SQL 层过滤**，不得查全量再在前端隐藏 |
| `guardOwnership(type, id, user)` | → `{ ok }` 或 `{ status, code }` | 先取该行；不存在或对当前身份不可见 → `404`；admin → 放行；否则比对 `author_id === user.sub`，不符 → `403` |

- `type` 枚举：`news` | `biographies` | `events`，映射到 `news_events` / `biographies` / `event_records` 三张表。
- 权限判断中的用户身份**一律来自 D1 回查**（`/api/me` 与 `requireAdmin` 都回查），不信 JWT 载荷的 `role`。
- **403 与 404 的取舍**（契约 §2.1）：看不到的行一律 `404`，避免把「存在但无权」暴露成 `403`。因此 `guardOwnership` 的可见性检查要**先于**归属检查。

### 4.2 W3：新闻（结构化一行一记录）✅ 已实现（`src/news.js`，验收记录见 §11）

| 方法 | 路径 | 鉴权 | 请求 | 响应 |
|---|---|---|---|---|
| GET | `/api/news?limit=5&offset=0` | 否（按可见性收窄） | — | `{ "news": [ NewsItem ], "total": 37 }` |
| POST | `/api/news` | 是 + `co-creator`/`admin` | `{ "time_mode": "exact", "time": "...", "range_end": null, "time_label": null, "sort_position": null, "location": "", "content": "...", "visibility": "public" }` | `201 { "news": NewsItem }` |
| PUT | `/api/news/:id` | 是 + `co-creator`/`admin`，且归属校验（本人或 admin） | 同 POST | `200 { "news": NewsItem }` |

```json
// NewsItem
{ "id": 1, "time": "2025-01-01T00:00:00Z", "time_mode": "exact", "range_end": null,
  "time_label": null, "sort_position": null,
  "location": "教室", "content": "...",
  "author_id": 2, "author_nickname": "小明", "visibility": "public", "created_at": "..." }
```

- `author_id` **由服务端从 D1 回查到的 `currentUser` 取，忽略请求体中的同名字段**（§11.2 已实测伪造无效）。
- `content` 上限 5000 字符；`location` 可空、上限 200；`visibility` 缺省 `public`。
- **`time_mode`**（迁移 0010）：时间形态，`exact`（默认，精确时间）/ `day`（精确到天）/ `range`（时间区间）。决定 `time` 的解析与归一化方式：
  - `exact`：`time` 为 ISO 8601，服务端归一化为 UTC `...Z`（纯数字字符串一律拒绝）；若缺省但带了 `time_label`，`time` 用录入时间兜底；两者都没给 → `400`。
  - `day`：`time` 为 `YYYY-MM-DD`，服务端归一为当天 `00:00:00.000Z`（UTC 零点），`range_end` 必须为 `null`；非法日期或不存在日期（如 `2024-02-30`）→ `400`。
  - `range`：`time` 为区间**头一天** `YYYY-MM-DD`（同样归一为 UTC 零点），`range_end` 为区间**结束日** `YYYY-MM-DD` 且必须 ≥ `time`；缺 `range_end` 或倒挂 → `400`。**排序始终按 `time`（即区间头一天）**，不按结束日。
  - `time_mode` 缺省 `exact`；非法值 → `400 time_mode must be one of exact, day, range`。
- **`time_label`**（每种时间形态下都是**选填项**）：自定义时间词条，如「2019年春」「初三上学期期中考」，最长 50 字；空串或 `null` = 无词条。列表显示时：有 `time_label` 则显示词条；否则按形态显示——`exact` 显示 `time` 时间戳；`day` 显示 `YYYY-MM-DD`；`range` 显示 `起 ~ 止`。
- **`sort_position`**（可选，迁移 0008/0009/0010）：插入位置——`0` = 置顶（列表最前）；正整数 `k` = 插到**第 `k` 条未定位新闻之后**；`null`/缺省 = 按 `time` 排序。**迁移 0010 起所有时间形态都可以带 `sort_position`**（不再依赖 `time_label`）；非整数 / 负数 → `400 sort_position must be a non-negative integer`。
- 列表排序规则：未定位新闻按 `time DESC, id DESC` 排成基准序列，再按 `sort_position` 升序把定位新闻插入基准序列第 `sort_position` 条之后（`0` = 最前；超出末尾的落到列表最后）。同位置允许重复，按 `time DESC, id DESC` 依次插入。前端下拉「在第 k 条（时间）之后」的 `k` 与 `sort_position` 一一对应。
- 未登录只能拿到 `public`；登录非 admin 为 `public + internal`；`admin` 不过滤。`total` 与列表用同一套过滤条件。
- 失败：`400`｜`401`｜`403`（`read-only` 尝试写入）｜`500`。

#### `PUT /api/news/:id` — 编辑（§4.2 补充，已实现）

- **整条覆盖**，不是字段级 patch；请求体形状与 POST **完全相同**（`time`/`content` 必填，`location`/`visibility` 可选）。
- 鉴权：`co-creator+` **且** 过 `guardOwnership` —— 属于别人 → `403`；对自己不可见 → `404`（不泄露存在性）；`admin` 放行。
- **`author_id` 不被修改**：编辑不改变原作者，即使 admin 替人改也不变。
- 写入前存一份**旧内容快照**（§8/W8），保留「改成这样之前是什么样」。
- **不修改 `created_at`**；`news_events` 表没有 `updated_at` 列，因此编辑后没有额外时间戳可看。
- 没有 `GET /api/news/:id`：新闻只能在列表里读与改，前端因而采用**内联编辑**。
- 失败：`400`｜`401`｜`403`｜`404`（不存在或不可见）。

### 4.3 W4：传记 / 事件记录（整篇 Markdown，PUT 全覆盖）✅ 已实现（`src/wiki.js`，验收记录见 §12）

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/biographies?limit=&offset=` | 否（按可见性收窄） | `{ "biographies": [ MarkdownDoc ], "total": n }` |
| GET | `/api/biographies/:id` | 否（不可见 → 404） | `{ "biography": MarkdownDoc }` |
| POST | `/api/biographies` | 是 + `co-creator`/`admin` | `201 { "biography": MarkdownDoc }`，请求 `{ "title", "content" }` |
| PUT | `/api/biographies/:id` | 是 + 归属校验（本人或 admin） | `200 { "biography": MarkdownDoc }`，请求 `{ "title", "content" }` |
| GET | `/api/events`、`/api/events/:id` | 同传记 | 键名分别为 `events` / `event` |
| POST | `/api/events`、`PUT /api/events/:id` | 同传记 | `{ "title", "content" }` |

```json
// MarkdownDoc（传记与事件记录同形）
{ "id": 1, "title": "张三", "content": "# Markdown ...",
  "author_id": 2, "author_nickname": "小明", "visibility": "public",
  "created_at": "...", "updated_at": "..." }
```

- **PUT 整篇覆盖**，不做字段级 patch；服务端在 `UPDATE` 时手写 `updated_at = datetime('now')`（W1 决策，不用触发器）。
- `content` 上限 100000 字符（超限 `400`）；`title` 1–200 字符。
- **列表不带 `content`**，避免一页拉回上百篇 Markdown；取全文走单条详情。
- **单条详情也必须按可见性过滤**（与列表同一套规则）：不可见与不存在返回**完全相同的 `404`**，不泄露「内容存在但你看不到」。
- `author_id` 只取服务端回查身份，请求体同名字段被忽略。
- `PUT` 不传 `visibility` 时**保持原值**（避免普通编辑者意外改变可读范围）；**非 admin 不得把内容设为 `admin_only`**（`403`，最小权限收口）。
- 失败：`400`｜`401`｜`403`（非本人且非 admin）｜`404`（不存在或不可见）。
- 存储的是**原始 Markdown**，后端不做 HTML 过滤；净化在前端渲染管线（`marked → DOMPurify`）完成，见 §13。

### 4.4 删除与可见性修改（W6 已实现删除）

| 方法 | 路径 | 鉴权 | 成功 |
|---|---|---|---|
| DELETE | `/api/news/:id` | 本人或 `admin`（且 ≥ `co-creator`） | `204` |
| DELETE | `/api/biographies/:id` | 同上 | `204` |
| DELETE | `/api/events/:id` | 同上 | `204` |
| DELETE | `/api/posts/:id` | 本人或 `admin` | `204`（**软删除**） |
| DELETE | `/api/replies/:id` | 本人或 `admin` | `204`（**软删除**） |
| PATCH | `/api/content/:type/:id/visibility`（`type` ∈ `news` \| `biographies` \| `events`） | 仅 `admin`，请求 `{ "visibility": "internal" }` → `200`（详见 §4.7） | W7 |

> 反馈相关端点已独立成 §4.6。

**删除语义（两种，按内容类型区分）**：

| 内容 | 方式 | 可恢复 | 理由 |
|---|---|---|---|
| 新闻 / 纪传 / 编年 | **硬删除**（DELETE FROM） | ❌ | 契约 §4.4 原定；单篇文档不应无限堆积 |
| 讨论帖 / 回复 | **软删除**（置 `is_hidden = 1`） | ✅ admin 可恢复 | 契约 §4.5.1 #8「不做硬删除」 |

- 归属校验统一复用 `guardOwnership`：**不可见 → `404`**（不泄露存在性）、**他人内容 → `403`**、admin 放行。
- 删除不存在的 id → `404`；重复删除已软删除的讨论帖 → `204`（幂等）；非整数 id → `404`。
- 讨论区软删除时**同时清空该条的定向隐藏名单**（已整条不可见，名单无意义）。
- 非 `co-creator` 的 `read-only` 用户不能靠 DELETE 获取写权限 → `403`。

---

### 4.5 讨论区（帖子 + 回复）

> **状态**：契约已定稿，代码已实现并验收（§9）。
> **定位**：自主讨论区 —— 类似论坛帖子，但**每人每日发帖限量**，以避免闲聊稀释内容。

#### 4.5.1 业务规则（硬约定）

| # | 规则 |
|---|---|
| 1 | **发帖限量**：`read-only` / `co-creator` 每日最多 **3 条**（常量 `POST_DAILY_LIMIT`）。**`admin` 不限**（见下）。**回复不计入限额** |
| 2 | **「日」的定义**：`Asia/Shanghai`（**UTC+8**）的 00:00 为分界。SQL 用 `date(created_at, '+8 hours')`，不用 `localtime`（依赖服务器时区，D1 下不可控） |
| 3 | **谁能发**：任意登录用户（`read-only` / `co-creator` / `admin` 均可）。未登录 → `401` |
| 3.1 | **`admin` 不受发帖限额**。限额的目的是防闲聊刷屏，针对普通同学；admin 发的是公告与运营内容，被 3 条/日卡住会连当天的问题都回不了。系统其它地方已给 admin 开了绿灯（删他人内容、改可见性、隐藏），这里保持一致 |
| 4 | **谁能看**：**所有人**（包括未登录）。列表 `GET /api/posts` 不要求 token |
| 5 | **部分隐藏**：`admin` 可对**单条帖子或单条回复**置 `is_hidden = 1`。隐藏后：普通用户看不到该条（列表里**整条不返回**，**不是打码**）；`admin` 仍可见并带 `is_hidden: true` |
| 6 | 被隐藏的**帖子**下所有回复一并不可见（避免"主帖消失但回复飘着"）；被隐藏的**回复**不影响主帖与其它回复 |
| 7 | 只有 `admin` 能改 `is_hidden`；非 admin 调用 → `403` |
| 8 | **不做硬删除**；删除与隐藏均落到 `is_hidden`（软删除），内容保留在库中，admin 可恢复（详见 §4.4 删除语义） |

#### 4.5.2 数据形状

```json
// Post
{ "id": 1, "user_id": 3, "author_nickname": "小明",
  "content": "今天的话题……", "is_hidden": false,
  "hidden_for_user_ids": [7],          // 仅 admin 响应里出现（§4.5.8）
  "created_at": "2025-01-01T00:00:00Z",
  "reply_count": 2,
  "replies": [ Reply ] }

// Reply
{ "id": 7, "post_id": 1, "user_id": 4, "author_nickname": "小红",
  "content": "同意", "is_hidden": false,
  "hidden_for_user_ids": [],           // 仅 admin 响应里出现（§4.5.8）
  "created_at": "..." }
```

- `author_nickname` 由服务端 JOIN `users` 得到（空昵称回退为用户名），客户端传入的同名字段一律忽略。
- `content` 上限：帖子 **2000** 字符、回复 **500** 字符（超限 `400`）；不可为空。
- `reply_count` 统计**当前身份可见**的回复数（admin 包含已隐藏的）。

#### 4.5.3 `GET /api/posts?limit=&offset=` — 列表

- 鉴权：**否**（匿名可读）；带 token 时若为 `admin`，响应额外包含已隐藏条目
- 成功 `200`：

```json
{
  "posts": [ Post ],
  "total": 12,
  "quota": { "limit": 3, "used": 1, "remaining": 2, "reset_at": "2025-01-02T16:00:00Z" }
}
```

- `quota` 的 `used`/`remaining` 是**调用者本人**的今日用量；**未登录时 `quota` 为 `null`**。
- `reset_at`＝当前 UTC+8 日期的次日 00:00 对应的 UTC 时刻（即北京时间次日 0 点）。
- **`admin` 的 `quota` 带 `"unlimited": true`**，此时 `limit` / `remaining` 为 `null`、`reset_at` 为 `null` ——
  前端据此显示「不限」而不是「今日还可发 N 条」。`used` 仍然如实统计（便于观察 admin 发了多少）。

```json
// admin 的 quota
{ "limit": null, "used": 7, "remaining": null, "unlimited": true, "reset_at": null }
```
- 排序：`created_at DESC, id DESC`；`replies` 按 `created_at ASC, id ASC`（讨论按时间正序读）。
- 分页参数同 §5。

#### 4.5.4 `POST /api/posts` — 发帖

- 鉴权：**是**（任意角色）
- 请求：`{ "content": "..." }`
- 成功 `201`：`{ "post": Post, "quota": { ... } }`（返回新 quota 便于前端立即更新剩余次数）
- 失败：
  - `400 VALIDATION_ERROR`（`content` 缺失 / 空白 / > 2000 字符）
  - `401 UNAUTHORIZED`
  - **`429 TOO_MANY_REQUESTS`**：今日已达 3 条（**`admin` 永不返回此码**）。响应体额外带 `quota`：
    ```json
    { "error": { "code": "TOO_MANY_REQUESTS", "message": "Daily post limit reached" },
      "quota": { "limit": 3, "used": 3, "remaining": 0, "reset_at": "..." } }
    ```
- **并发安全**：限额判断与插入必须是**一条原子语句**（`INSERT ... SELECT ... WHERE (SELECT count(*)...) < <上限>`），禁止"先 SELECT count 再 INSERT"（两个请求同时通过检查会变成 4 条）。`changes === 0` 即视为超限。
- **admin 豁免的实现方式**：给 `admin` 传一个极大的上限（`Number.MAX_SAFE_INTEGER`），**SQL 一字不改**。不要为 admin 单写一条不带 `WHERE` 的 INSERT —— 两套语句等于两份逻辑，早晚分叉。

#### 4.5.5 `POST /api/posts/:id/replies` — 回复

- 鉴权：**是**（任意角色，**不受每日限额约束**）
- 请求：`{ "content": "..." }`
- 成功 `201`：`{ "reply": Reply }`
- 失败：`400`（空白 / > 500 字符）｜`401`｜`404`（帖子不存在或对当前身份不可见 —— 隐藏帖子下不能回复）

#### 4.5.6 `PATCH /api/posts/:id/hidden` 与 `PATCH /api/replies/:id/hidden` — 隐藏（全局 / 定向）

- 鉴权：**是 + `admin`**
- 请求体：**至少一个**字段，可同时给（§4.5.8）：

```json
{ "is_hidden": true }                          // 全局隐藏 / 恢复
{ "hidden_for_user_ids": [3, 7] }              // 定向隐藏（全量覆盖）
{ "is_hidden": false, "hidden_for_user_ids": [] }  // 全部恢复
```

- 成功 `200`：`{ "post": Post }` / `{ "reply": Reply }`（返回更新后的完整对象，含定向名单）
- 失败：`400`（`is_hidden` 非布尔 / `hidden_for_user_ids` 非正整数数组 / 两个字段都没给）｜`401`｜`403`（非 admin）｜`404`
- 语义：`true` 隐藏、`false` 恢复。这是**可逆**操作，不丢内容。
- `hidden_for_user_ids` 是**全量覆盖**（先删后插），不是增量；指向不存在用户的 id **静默忽略**（不报错，避免前端拿旧 id 就全失败）。

#### 4.5.7 错误码补充

`429 TOO_MANY_REQUESTS` 是本项目**唯一**的业务配额错误码，**仅**用于 §4.5.4 的每日发帖上限，不得挪作他用。

#### 4.5.8 隐藏的两级语义（W6 新增：按用户隐藏）

隐藏分两个**正交**维度，两者取「或」——任一命中即不可见：

| 维度 | 存储 | 作用域 | 谁能设 |
|---|---|---|---|
| **全局** | `posts.is_hidden` / `post_replies.is_hidden` = 1 | 除 admin 外**所有人** | admin |
| **定向** | `post_hidden_users` / `reply_hidden_users` 有记录 | **仅被点名的用户**，其他人照常看到 | admin |

可见性判定（未登录、登录非 admin、admin 三者口径）：

| 身份 | 全局隐藏的条目 | 对自己定向隐藏的条目 | 对**别人**定向隐藏的条目 |
|---|---|---|---|
| 未登录 | ❌ 不可见 | ——（无身份） | ✅ 可见 |
| 登录非 admin | ❌ 不可见 | ❌ 不可见 | ✅ 可见 |
| admin | ✅ 可见（带 `is_hidden: true`） | ✅ 可见（带 `hidden_for_user_ids`） | ✅ 可见 |

约束：

1. **admin 永远可见**，且响应里带 `hidden_for_user_ids`（仅 admin 有该字段），前端据此展示「对 N 人隐藏」。
2. **主帖对某用户隐藏时，该用户也看不到它的全部回复**（避免「回复飘在看不见的主帖下」）。
3. **被定向隐藏的主帖下不能回复** → `404`（与全局隐藏一致，不泄露主帖存在性）。
4. `total` 按**当前身份可见**计数，因此不同用户看到的 `total` 可能不同。
5. 定向隐藏名单筛选**在 SQL 层完成**（`NOT IN (SELECT ... WHERE user_id = ?)`），不在应用层过滤，避免分页与 `total` 口径不一致。
6. 不做硬删除；两种隐藏都是可逆软隐藏。

---

### 4.6 反馈（W7 已实现）

> **状态**：契约定稿 + 代码已实现（`src/feedback.js`），验收记录见 §14。
> **定位**：共创者 → 管理员的单向留言通道。不是讨论区，**管理员不在此回复**。

#### 4.6.1 业务规则（硬约定）

| # | 规则 |
|---|---|
| 1 | **谁能提交**：`co-creator` / `admin`。`read-only` → `403`；未登录 → `401` |
| 2 | **谁能读**：**仅 `admin`**（含自己提交的）。非 admin 一律 `403`，不区分「是不是你自己的」 |
| 3 | **状态枚举**：`open` / `done`，落库为 `is_resolved` 的 `0` / `1` |
| 4 | **不做删除**。反馈只能被标记为 `done`，历史全量保留（与讨论区软删除口径一致） |
| 5 | **提交者不匿名**：`user_id` 只取服务端回查身份，请求体里的同名字段被忽略 |
| 6 | **不做每日限额**。反馈不同于发帖，不应阻塞问题上报 |

#### 4.6.2 数据形状

```json
// Feedback
{ "id": 1, "user_id": 3, "author_nickname": "小明",
  "content": "请给新闻页加分页",
  "status": "open",              // open | done（对外只暴露 status，不暴露 is_resolved）
  "created_at": "2025-01-01 00:00:00",
  "resolved_at": null }           // 仅 status=done 时有值
```

#### 4.6.3 端点

| 方法 | 路径 | 鉴权 | 成功响应 |
|---|---|---|---|
| POST | `/api/feedback` | 是 + `co-creator`/`admin` | `201 { "feedback": Feedback }`，请求 `{ "content": "..." }` |
| GET | `/api/feedback?status=&limit=&offset=` | **仅 `admin`** | `200 { "feedbacks": [Feedback], "total": n }` |
| PATCH | `/api/feedback/:id` | **仅 `admin`** | `200 { "feedback": Feedback }`，请求 `{ "status": "done" }` |

- `content` 上限 **1000** 字符（`trim()` 后不能为空）；超限或空 → `400 VALIDATION_ERROR`。
- `?status=` 省略 = 不过滤；只接受 `open` / `done`，其它值 → `400`（不静默忽略，否则管理员以为筛过了）。
- `PATCH` 只接受 `status` 两个枚举值；**幂等** —— 把已是 `done` 的再置 `done` 仍返回 `200`，`resolved_at` 不变（保留首次处理时间）。
- 非法 id（非整数）→ `404`；id 不存在 → `404`。
- 列表排序：`created_at DESC, id DESC`；分页遵循 §5。
- `resolved_at` 由服务端在 `open → done` 转换时写 `datetime('now')`；回退到 `open` 时置 `NULL`。

#### 4.6.4 为什么读权限只给 admin

反馈里常含「哪里坏了 / 谁在捣乱」这类信息，若对被反馈的对象可见，会直接劝退提交者。因此**提交者本人在列表接口上也看不到自己的反馈** —— 这是有意为之，不是遗漏。（如将来需要“我的反馈”视图，应单开 `GET /api/feedback/mine`，而不是放宽本接口。）

---

### 4.7 内容可见性调整（W7 已实现）

> **状态**：已实现（`src/content.js`），验收记录见 §16。
> **定位**：管理员把某条内容从 `public` 收窄为 `internal` / `admin_only`，或放宽回来。

| 方法 | 路径 | 鉴权 | 成功响应 |
|---|---|---|---|
| PATCH | `/api/content/:type/:id/visibility` | **仅 admin** | `200`，响应键名见 §4.7.2，请求 `{ "visibility": "internal" }` |

#### 4.7.1 硬约定

| # | 规则 |
|---|---|
| 1 | `type` 只接受 `news` / `biographies` / `events`；其它值 → `404`（**不 400**，不泄露白名单形状） |
| 2 | **表名永远不来自用户输入**：只经由 `rbac.js` 的 `CONTENT_TYPES` 白名单映射，从根本上不存在 SQL 注入面 |
| 3 | 仅 `admin` 可调；未登录 `401`，其余角色 `403` |
| 4 | 请求体 `visibility` 必须是三枚举之一，否则 `400` |
| 5 | **不做归属校验**：可见性收窄本身就是管理动作，全站内容都是管理对象（与 PUT 不同） |
| 6 | 目标不存在 → `404`；非整数 id → `404` |
| 7 | **不修改 `updated_at`**（它标记的是**内容**变更，改可见性不算），避免“改了下可见性就显示成刚编辑过” |
| 8 | 幂等：设为相同值仍 `200` |

#### 4.7.2 响应键名

与各自列表接口的键名对齐，前端无需再分情况：

| `type` | 响应体 |
|---|---|
| `news` | `{ "news": News }` |
| `biographies` | `{ "biography": MarkdownDoc }` |
| `events` | `{ "event": MarkdownDoc }` |

> 单数/复数不一致（`biography` / `event`）是既有口径，此处**沿用不变**，以免前端两套键名并存。

---

### 4.8 内容定向隐藏（按用户）

> **状态**：已实现（`src/content.js`），验收记录见 §18。
> **定位**：与 §1.2 的**角色档位**是两个不同维度，两者**叠加生效**。
> **语义选型**：沿用讨论区 §4.5.8 的「定向静音」—— 让**指定用户**看不到某条内容，
> 其他人不受影响。**不是**白名单（做不到「只给某几个人看」）。

#### 4.8.1 两个维度的区别（别搞混）

| 维度 | 表 | 表达的意思 | 谁能设 |
|---|---|---|---|
| **角色档位**（§1.2） | 内容行的 `visibility` 列 | 「公开 / 登录可见 / 仅 admin」 | admin（§4.7）与作者（写入时） |
| **定向隐藏**（本节） | `content_hidden_users` | 「除了张三，其他人都能看」 | **仅 admin** |

**叠加规则**：两者取**或** —— 任一命中即不可见。

| 内容 visibility | 张三是否在隐藏名单 | 张三能否看到 |
|---|---|---|
| `public` | 否 | ✅ |
| `public` | **是** | ❌ 列表不返回、详情 `404` |
| `internal` | 否（张三已登录） | ✅ |
| `admin_only` | —— | ❌（张三非 admin） |
| 任意 | ——（**admin 本人**） | ✅ 永远可见，且响应带 `hidden_for_user_ids` |

#### 4.8.2 端点

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| PATCH | `/api/content/:type/:id/hidden` | **仅 admin** | 请求 `{ "user_ids": [3, 7] }`，**整组覆盖** |

- `type` ∈ `news` \| `biographies` \| `events`，与 §4.7 同一套白名单（越界 `404`）。
- `user_ids` 必须是整数数组；空数组 `[]` = 清除全部隐藏。
- **整组覆盖语义**（而非增删单个）：前端提交完整名单，一次调用完成「取消张三 + 新增李四」。
  避免「先 DELETE 后 INSERT」两条请求之间出现中间态。
- 不存在的 user_id 被**静默丢弃**（不报 400）：可能刚被删号，不应因此让整个操作失败。
- 非整数 / 非数组 / 缺字段 → `400`；内容不存在 → `404`。
- 响应：`200 { "hidden_for_user_ids": [3,7] }`（回读库中真实结果，不回显请求体）。
- **不碰 `updated_at`**（同 §4.7.1 #7：改的是可见性，不是内容）。
- 幂等：重复提交同一名单结果一致。

#### 4.8.3 读取侧的强制要求

**列表与单条详情都必须把这条过滤写进 SQL**，不得在应用层过滤：

```sql
-- 登录且非 admin 时追加：
AND id NOT IN (SELECT content_id FROM content_hidden_users
                WHERE type = ? AND user_id = ?)
```

> 为什么必须两个都过滤：只过滤列表、漏掉详情，是最容易发生的漏洞——
> 被隐藏者直接 `GET /api/biographies/123` 就能读到全部内容。
> 本项在验收里单独验证（§18.3），且与 §1.2 的角色过滤**叠加**而非替代。

#### 4.8.4 与讨论区的一致性

`content_hidden_users` 与 `post_hidden_users` / `reply_hidden_users` 语义相同，
但**表不复用**：讨论区的两张表以 `post_id` / `reply_id` 为主键列，
内容表需要 `(type, content_id)` 两列定位。强行合并会让主键与外键都变得可疑。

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
export function getUser()          // 仅解析 JWT payload → { id, username, role }，仅供 UI 隐藏按钮
```

- `getUser()` 的结果**绝不是访问控制**（Structure.md §8.3）；真正的判断永远在服务端。
- token **不得**放进 URL / query string / 日志。

---

## 7. 待补 / 未决事项

| # | 事项 | 状态 |
|---|---|---|
| 1 | `co-creator` 拼写 | ✅ 已定死（见 §1.1） |
| 2 | `author_id` / `visibility` 是否 `NOT NULL` | ✅ 是（W1 空库，见 `schema.sql`） |
| 3 | 注册是否直接返回 token | ✅ 否（见 §3.1） |
| 4 | role 变更是否作废旧 token | ✅ 不作废（W8 用 `token_version` 收口） |
| 5 | 种子 admin 的具体导入方式（SQL + 预计算哈希） | ✅ 已定：`node scripts/seed-admin.mjs` 打印 SQL，或 `node scripts/seed-admin.mjs --run --local` 直接执行；哈希与 API 共用 `src/auth.js` 的 `hashPassword()`，幂等 `ON CONFLICT DO NOTHING` |

---

## 8. W1 验收记录

环境：本地 `wrangler dev`（`class-history` 本地 D1，JWT_SECRET 走 `.dev.vars`）。

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 1 | `POST /api/signup` 新用户名 | `201`，`role = read-only` | ✅ 201 |
| 2 | `POST /api/signup` 用户名大小写混写 `Alice` | 存为 `Alice`（保留大小写，比较用 COLLATE NOCASE） | ✅ |
| 3 | `POST /api/signup` 带 `role: "admin"` | 忽略，仍为 `read-only` | ✅（防自我提权） |
| 4 | `POST /api/signup` 重复用户名 | `409 CONFLICT` | ✅ |
| 5 | `POST /api/signup` 密码 < 8 | `400 VALIDATION_ERROR` | ✅ |
| 6 | `POST /api/signup` 用户名非法 / body 非 JSON | `400` | ✅ |
| 7 | `POST /api/login` 正确凭据 | `200` + `token` + `user` | ✅ |
| 8 | `GET /api/me` 带 token | `200`，回查 D1 | ✅ |
| 9 | `GET /api/me` 无 token / 无 Bearer 前缀 | `401 UNAUTHORIZED` | ✅ |
| 10 | `GET /api/me` 篡改签名末位 | `401` | ✅ |
| 11 | `GET /api/me` 换 `JWT_SECRET` 签的 token | `401` | ✅ |
| 12 | `GET /api/me` 过期 token | `401` | ✅ |
| 13 | `GET /api/me` 合法签名但用户已删除 | `401`（非 404） | ✅ `"User not found"` |
| 14 | `POST /api/login` 密码错 vs 用户名不存在 | 两响应**完全一致**（防枚举） | ✅ 字节级一致 |
| 15 | 种子 admin 登录后 `/api/me` | `role = admin` | ✅ |
| 16 | 未知路由 | `404 NOT_FOUND` | ✅ |

未覆盖（W2 范围，W1 明确不做）：`getVisibilityFilter`、`guardOwnership`。

---

## 9. 讨论区验收记录（§4.5）

环境：本地 `wrangler dev`，3 个账号（`admin` / `alice` / `bob`，后两者 `read-only`）。

### 9.1 发帖与限额

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 1 | 匿名 `GET /api/posts` | `200`，`quota: null` | ✅ |
| 2 | 未登录 `POST /api/posts` | `401` | ✅ |
| 3 | `content` 全空白 / > 2000 字符 | `400` | ✅ |
| 4 | alice 连发 4 条 | `201, 201, 201, 429` | ✅ |
| 5 | 429 响应体 | 带 `code` + 完整 `quota` | ✅ `reset_at: 2026-12-09T16:00:00Z`（= 北京 12-10 00:00）|
| 6 | bob 发帖 | `201`（不受 alice 额度影响） | ✅ |
| 7 | **并发 10 个发帖请求** | 恰好 3 个 `201`、7 个 `429` | ✅ 3/7，入库恰好 3 条 |
| 8 | 把已有帖改到前一天后 | 额度释放，`quota.used` 归 0，可再发 | ✅ |

### 9.2 回复

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 9 | alice 已发满 3 条帖后连回 3 条 | 全部 `201`（回复不计限额） | ✅ |
| 10 | 回复后 `quota.used` | 仍为 3（不因回复增长） | ✅ |
| 11 | 回复 > 500 字符 | `400` | ✅ |
| 12 | 回复不存在的帖 | `404` | ✅ |

### 9.3 部分隐藏（`hidden`）

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 13 | alice（非 admin）`PATCH /api/posts/:id/hidden` | `403` | ✅ |
| 14 | bob（非 admin）`PATCH /api/replies/:id/hidden` | `403` | ✅ |
| 15 | 匿名 `PATCH` | `401` | ✅ |
| 16 | `is_hidden` 非布尔 | `400` | ✅ |
| 17 | 隐藏不存在的帖/回复 | `404` | ✅ |
| 18 | 隐藏单条回复后匿名列表 | 该回复**整条不出现** | ✅ |
| 19 | 同上，admin 列表 | 仍可见且 `is_hidden: true` | ✅ |
| 20 | `reply_count` 随身份收窄 | 匿名 3 / admin 4 | ✅ |
| 21 | 隐藏整条帖子后匿名与 alice 列表 | 不出现，`total` 减 1 | ✅ |
| 22 | 同上，admin 列表 | 仍可见，`is_hidden: true` | ✅ |
| 23 | 隐藏帖子下回复 | 普通用户 `404`；admin `201` | ✅ |
| 24 | 恢复（`is_hidden: false`） | 所有人重新可见，回复数复原 | ✅ |

### 9.4 分页

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 25 | `limit=2` / `offset=2` | 正确切片，`total` 为全局数 | ✅ |
| 26 | `limit=abc` | `400` | ✅ |
| 27 | `limit=999` | `200`，截断为 100 以内 | ✅ |

全程 86 个请求，**0 个 5xx**。

---

## 10. W2 验收记录（RBAC）

环境：本地 `wrangler dev`，账号 `admin`（id1）/ `ro`（id2, read-only）/ `co`（id3, co-creator）。
内容：`id1=co/public`、`id2=co/internal`、`id3=co/admin_only`、`id4=ro/public`。

### 10.1 中间件与角色变更

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 1 | 匿名 `GET /api/admin/users` | `401` | ✅ |
| 2 | 匿名 `PATCH /api/admin/users/:id/role` | `401` | ✅ |
| 3 | `read-only` 访问管理端点 | `403` | ✅ |
| 4 | `read-only` 把自己提升为 `admin` | `403` | ✅ |
| 5 | `read-only` 隐藏帖子 | `403` | ✅ |
| 6 | `co-creator` 把自己提升为 `admin` | `403` | ✅ |
| 7 | `role` 非法值（`superadmin` / `co-creater` / `null` / `123`） | `400` | ✅ 四种全拒 |
| 8 | 用户不存在 | `404` | ✅ |
| 9 | 用户 id 非数字 | `400` | ✅ |
| 10 | **降级最后一个 admin** | `409`，且角色不变 | ✅ `"Cannot demote the last admin"` |
| 11 | 有 2 个 admin 时降级其中一个 | `200` | ✅ |

### 10.2 并发竞态（最关键）

| # | 场景 | 期望 | 实测 |
|---|---|---|---|
| 12 | 3 个 admin 同时互相降级 | 至少留 1 个 admin | ✅ 最终 2 个 |
| 13 | **仅 2 个 admin，10 个并发降级请求**（5 轮 × 2 目标） | 最终恰好 1 个 admin | ✅ `count = 1`，1 个 200 + 9 个 403 |

> 保护写在 SQL 的 WHERE 里而非「先 count 再 update」，所以并发下不会双双成功。

### 10.3 降权后权限立即收窄（以 D1 为准）

> **W8 注**：本节记录的是 `token_version` 上线前的行为（旧 token 仍可用，
> 权限按库中角色收窄）。W8 后同一场景会先返回 `401`（token 已作废），
> 见 §3.6 与 §11.6。本节保留作为历史记录，其结论「一律以 D1 为准」仍然成立。

| # | 用例 | 期望 | 实测 |
|---|---|---|---|
| 14 | `ro` 持 admin token 访问管理端点 | `200` | ✅ |
| 15 | 把 `ro` 降为 read-only 后，**同一 token** 再访问 | `403` | ✅ |
| 16 | 同上，`/api/me` | `read-only`（JWT 里仍是 admin） | ✅ |
| 17 | 降权后同一 token 看不到隐藏帖子 | `false` | ✅ |

### 10.4 可见性与归属工具

`getVisibilityFilter`（纯函数）：

| 身份 | 生成 SQL |
|---|---|
| 未登录 | `visibility = 'public'` |
| `read-only` / `co-creator` | `visibility IN ('public','internal')` |
| `admin` | `1 = 1` |
| 脏角色（如 `superadmin`） | 降级为 `visibility IN ('public','internal')` |

`guardOwnership`（写路径守卫，真实数据实测）：

| 内容 | co-creator | admin | read-only |
|---|---|---|---|
| 自己的 public | `200` | `200` | `403`（无写权） |
| 自己的 internal | `200` | `200` | `403` |
| 自己的 admin_only | `404` | `200` | `404` |
| **他人的** public | `403` | `200` | `403` |

- `admin_only` 对非 admin 返回 `404` 而非 `403` —— 不泄露「这条内容存在」。
- `type` 白名单防注入：`users` / `news_events; DROP TABLE users` / `__proto__` / `toString` 全部 `404`。
- 匿名访问 → `401`。

---

## 11. W3 验收记录（`news_events` 真表越权）

> 验收脚本：`scripts/verify-w3-news.sh`（可重复运行，每次自动新建测试账号）。
> 环境：本地 `wrangler dev` + 本地 D1，脚本 **28 条用例全部通过**。
> 覆盖的是**真实路由 + 真实表 + 真实中间件**，不是单测桩。

### 11.1 写权限（POST /api/news）

| 用例 | 期望 | 结果 |
|---|---|---|
| 未登录发新闻 | `401` | ✅ |
| `read-only` 发新闻 | `403` | ✅ |
| `co-creator` 发 `public` | `201` | ✅ |
| `co-creator` 发 `internal` | `201` | ✅ |
| `admin` 发 `admin_only` | `201` | ✅ |
| `admin` 发 `public` | `201` | ✅ |

### 11.2 `author_id` 伪造（最关键的回退项）

| 用例 | 期望 | 结果 |
|---|---|---|
| `co-creator`（id=3）请求体带 `author_id: 1` | 落库为 `3`（服务端忽略请求体） | ✅ `author_id=3` |

> 若这里取了请求体的 `author_id`，任何人都能冒名发帖，`guardOwnership` 的归属校验会被完全绕开。

### 11.3 可见性过滤（GET /api/news，SQL 层）

| 身份 | 期望可见 `visibility` | 结果 |
|---|---|---|
| 未登录 | 仅 `public` | ✅ `public` |
| `read-only` | `public` + `internal` | ✅ |
| `co-creator` | `public` + `internal` | ✅ |
| `admin` | 全部（含 `admin_only`） | ✅ |
| 未登录响应正文中是否出现 `admin_only` 内容 | **否**（数据根本没发出） | ✅ 0 处 |

`total` 与列表用**同一套过滤条件**，不会出现「总数 7 但只列出 3 条」的信息泄露。

### 11.4 入参校验（POST /api/news）

| 用例 | 期望 | 结果 |
|---|---|---|
| 非法 `time`（`not-a-date`） | `400` | ✅ |
| 纯数字 `time`（`12345`，`new Date` 会误解析为公元 123 年） | `400` | ✅ |
| 缺 `content` / 全空白 `content` | `400` | ✅ |
| `content` 5001 字符（上限 5000） | `400` | ✅ |
| 非法 `visibility` 枚举 | `400` | ✅ |
| 非 JSON body / 数组 body | `400` | ✅ |

### 11.5 分页与时间归一化

| 用例 | 期望 | 结果 |
|---|---|---|
| `limit=abc` | `400` | ✅ |
| `limit=2` | 返回 2 条 | ✅ |
| `offset` 超过 `total` | 空列表 | ✅ |
| `time = 2025-05-01T08:00:00+08:00` | 归一化为 `2025-05-01T00:00:00.000Z` | ✅ |

### 11.6 降权后旧 token 失效 + 可见性以 D1 为准

> **W8 行为变更**：`token_version` 上线后，降权使旧 token 直接作废（`401`），
> 不再走「旧 token 仍可用、仅权限收窄」的老路径。为继续验证
> 「可见性依据是库中角色而非 JWT 快照」，本条改用**重新登录后的 token**。

| 用例 | 期望 | 结果 |
|---|---|---|
| 某用户被设为 `admin` 后可看到 `admin_only` | 可见 | ✅ |
| 随后被降为 `co-creator`，用**未变的旧 token** 请求 | `401`（已作废） | ✅ |
| 重新登录后读 `/api/news` | 立刻看不到 `admin_only` | ✅ |
| 新 token 访问 `/api/admin/*` | `403` | ✅ |

> 这是 `getVisibilityFilter` 必须基于 **D1 回查身份**（`loadCurrentUser`）而非 JWT 载荷的直接证据：重新登录拿到的 token 里 `role` 已是新值，但即使将来token 里的 role 再次滞后，过滤仍会按库执行。
> 旧路径的 403 保护依然存在（W2 已验），只是 W8 后大多数情况下会先被 401 拦住。

### 11.7 前端（T7 空壳）

| 检查 | 结果 |
|---|---|
| `/`、`/news`、`/login`、`/signup`、`/biographies`、`/events`、`/discussions`、`/feedback` 均 `200` | ✅ |
| `public/js/api.js` 的 JWT 解析（含 UTF-8 用户名）正确 | ✅ |
| 过期 token 被 `getUser()` 自动清理 | ✅ |
| 坏 token 不抛异常 | ✅ |
| 新闻正文走 `textContent`（`el()` 无 `innerHTML` 路径），XSS 载荷按纯文本呈现 | ✅ |

> 新闻正文在本周为**纯文本**渲染；Markdown + DOMPurify 管线属 W4 范围，届时需重跑 XSS 用例集。

---

## 12. W4 验收记录（`biographies` / `events` 真表越权）

> 验收脚本：`scripts/verify-w4-wiki.sh`（每次自动新建测试账号，可重复运行）。
> 环境：本地 `wrangler dev` + 本地 D1；**35 条用例全部通过**。
> 覆盖真实路由、真表、真实中间件，不含桩。

### 12.1 写权限（POST）

| 用例 | 期望 | 结果 |
|---|---|---|
| 未登录建纪传 | `401` | ✅ |
| `read-only` 建纪传 | `403` | ✅ |
| `co-creator` 建 `public` 纪传 / 编年 | `201` | ✅ |

### 12.2 `author_id` 伪造

| 用例 | 期望 | 结果 |
|---|---|---|
| 请求体带 `author_id: 1` | 落库为本人 id | ✅ |

### 12.3 **详情接口绕过检查**（W4 最关键的一条）

> 只过滤列表、不过滤详情，是最容易发生的漏洞：攻击者直接 `GET /api/biographies/<id>` 就能读到 `admin_only`。

| 身份 | 读 `admin_only` 详情 | 读 `internal` 详情 |
|---|---|---|
| 未登录 | `404` ✅ | `404` ✅ |
| `read-only` | `404` ✅ | `200` ✅ |
| `co-creator` | `404` ✅ | `200` ✅ |
| `admin` | `200` ✅ | `200` ✅ |

### 12.4 列表可见性

| 身份 | 期望可见 | 结果 |
|---|---|---|
| 未登录 | 仅 `public` | ✅ |
| `read-only` / `co-creator` | `public + internal` | ✅ |
| `admin` | 全部 | ✅ |

### 12.5 列表与详情的口径一致性

自动遍历「未登录列表里的每一条」，逐条匿名请求其详情：**全部 200 且全部为 `public`**，不存在「列表看得见、详情打不开」或「列表看不见、详情却能打开」的矛盾。✅

### 12.6 归属校验（PUT）

| 用例 | 期望 | 结果 |
|---|---|---|
| 另一 co-creator 改他人文章 | `403` | ✅ |
| `read-only` 改文章 | `403` | ✅ |
| 未登录改文章 | `401` | ✅ |
| `admin` 改他人文章 | `200` | ✅ |
| 本人改自己的文章 | `200` | ✅ |
| PUT 后 `title` 被整篇覆盖（中文保真） | 新值 | ✅ |
| PUT 后 `updated_at` 变化 | 由 `datetime('now')` 写入 | ✅ |

### 12.7 越权提权收口

| 用例 | 期望 | 结果 |
|---|---|---|
| `co-creator` 把文章设为 `admin_only` | `403` | ✅ |
| `admin` 设为 `admin_only` | `200` | ✅ |

### 12.8 入参校验

缺 `title` / `title` 全空白 / `title` 201 字符 / 非法 `visibility` / 非 JSON / `limit=abc` → 全部 `400`；非法 id（`abc`）与不存在的 id → `404`。✅

### 12.9 降权后旧 token 立即失去可见性

某用户 `admin` 时能读 `admin_only` 详情（`200`）；被降为 `co-creator` 后，**用未变的旧 token** 再读同一篇 → `404`。✅

---

## 13. 前端渲染管线约定（`public/js/markdown.js`）

```text
原始 Markdown ──marked.parse──▶ 不可信 HTML ──DOMPurify.sanitize──▶ 安全 HTML ──▶ innerHTML
```

**三条铁律**（违反即等于存储型 XSS）：

1. **只走这一条路**。正文是任何 co-creator 都能写的内容；任何绕过 `sanitizeMarkdown()` 直接 `innerHTML` 的写法都是漏洞。
2. **白名单**：`ALLOWED_TAGS` / `ALLOWED_ATTR` 收窄到 Markdown 常规产出的集合；`FORBID_TAGS` 额外禁掉 `script`/`style`/`iframe`/`object`/`embed`/`form`/`input`/`link`/`meta`/`base`。
3. **链接硬化**：协议白名单（`http`/`https`/`mailto`），净化后再补 `target="_blank"` 与 `rel="noopener noreferrer"`；图片加 `referrerpolicy="no-referrer"` 与 `loading="lazy"`。

### 13.1 XSS 用例集结果（`scripts/verify-xss.mjs`，**42 条全过**）

用 jsdom 造真实 DOM，跑真实管线：

| 类别 | 载荷示例 | 结果 |
|---|---|---|
| 原始 HTML 注入 | `<script>`、`<img onerror>`、`<svg/onload>`、`<iframe>`、`<object>`、`<embed>`、`<form>`、`<base>`、`<meta>`、`<link>`、`<style>` | 全部被剥离 ✅ |
| 协议注入 | `href="javascript:"`（含大小写混写）、`data:text/html`、`vbscript:`、`img src="javascript:"` | 属性被移除 ✅ |
| Markdown 语法注入 | `[x](javascript:)`、`![x](data:text/html,...)`、`[x](vbscript:)` | 全部被净化 ✅ |
| 变异向量 | `<math><mtext><script>`、`style="background:url(javascript:)"` | 全部被剥离 ✅ |
| 代码块转义 | 代码块/缩进代码块里的 `<script>` | 以转义文本呈现，无真实标签 ✅ |
| 执行痕迹 | 渲染后检查 `dom.window.__pwned` | 始终 `undefined` ✅ |
| **正常内容不被过度净化** | 标题/粗体/斜体/行内代码/列表/引用/表格/https 链接 | 全部保留 ✅ |

> 注意：正文里**作为纯文本**出现的 `javascript:` 字样（例如被转义成无 `href` 的 `<a>javascript:...</a>`）是无害的；断言只检查**属性值**里的危险协议。

### 13.2 第三方库与 vendor 目录

- `marked@18.4.1` + `dompurify@3.5.1`，版本在 `package.json` 中**锁定**。
- Cloudflare Assets 只发布 `public/` 下的文件，因此两者的**浏览器 ESM 构建**被复制到 `public/vendor/`：
  - `public/vendor/marked.esm.js` ← `node_modules/marked/lib/marked.esm.js`
  - `public/vendor/purify.es.mjs` ← `node_modules/dompurify/dist/purify.es.mjs`
- **升级依赖时必须同步复制这两个文件**，否则前端用的仍是旧版本。

### 13.3 前端路由（静态托管约束）

Cloudflare Assets 是纯静态托管，`/biographies/123` 这类子路径**没有对应文件会 404**，因此栏目内路由用 query string：

| 路径 | 含义 |
|---|---|
| `/biographies` | 列表 |
| `/biographies?new=1` | 新建 |
| `/biographies?id=123` | 详情 |
| `/biographies?id=123&edit=1` | 编辑 |

`events` 同理。

## 14. W6 验收记录：按用户隐藏（定向隐藏）

> 脚本：`scripts/verify-w6-targeted-hide.sh`（需 dev 在 8791 端口）
> 结果：**PASS=29 FAIL=0**

| # | 用例 | 期望 | 结果 |
|---|---|---|---|
| 1 | 非 admin 发起定向隐藏 | `403` | ✅ |
| 2 | 匿名发起定向隐藏 | `401` | ✅ |
| 3 | admin 设置 `hidden_for_user_ids: [B]` | `200` + 响应带回名单 | ✅ |
| 4 | 发帖人 A 仍可见 | 可见 | ✅ |
| 5 | **被定向的 B 看不到** | 不可见 | ✅ |
| 6 | 无关用户 C 仍可见 | 可见 | ✅ |
| 7 | 匿名仍可见 | 可见 | ✅ |
| 8 | B 的 `total` 比 A 少 | 少 | ✅ |
| 9 | B 回复被定向隐藏的主帖 | `404` | ✅ |
| 10 | A 回复自己的帖 | `201` | ✅ |
| 11 | 叠加全局隐藏后，C 也看不到 | 不可见 | ✅ |
| 12 | admin 始终可见 | 可见 | ✅ |
| 13 | 恢复（`is_hidden:false` + `[]`）后 B 又可见 | 可见 | ✅ |
| 14 | `hidden_for_user_ids` 非数组 | `400` | ✅ |
| 15 | 含非正整数 | `400` | ✅ |
| 16 | 含 `0` | `400` | ✅ |
| 17 | 空请求体（两字段都没给） | `400` | ✅ |
| 18 | 不存在的帖子 id | `404` | ✅ |
| 19 | 指向不存在用户 | `200`（静默过滤） | ✅ |
| 20 | 定向隐藏**回复**给 C → C 看不到，B 仍看到 | 分别不可见/可见 | ✅ |

**第 5 项是本功能的定义性断言**：隐藏真的只作用于被点名的用户，没有误伤其他人。

回归：`node scripts/verify-xss.mjs` → **PASS=42 FAIL=0**（未受影响）。

## 15. W6 验收记录：删除功能

> 脚本：`scripts/verify-w6-delete.sh`（需 dev 在 8791 端口）
> 结果：**PASS=27 FAIL=0**

| # | 用例 | 期望 | 结果 |
|---|---|---|---|
| 1 | B 删除 A 的纪传 | `403` | ✅ |
| 2 | 匿名删除 | `401` | ✅ |
| 3 | A 删除自己的纪传 | `204` | ✅ |
| 4 | 删除后详情接口 | `404` | ✅ |
| 5 | B 删除 A 的编年 | `403` | ✅ |
| 6 | A 删除自己的编年 | `204` | ✅ |
| 7 | B 删除 A 的新闻 | `403` | ✅ |
| 8 | A 删除自己的新闻 | `204` | ✅ |
| 9 | 新闻真的从列表消失（硬删除） | 消失 | ✅ |
| 10 | admin 删除他人的纪传 | `204` | ✅ |
| 11 | B 删除 A 的帖子 | `403` | ✅ |
| 12 | 匿名删除帖子 | `401` | ✅ |
| 13 | A 删除自己的帖子 | `204` | ✅ |
| 14 | 软删除后对 B 不可见 | 不可见 | ✅ |
| 15 | 软删除后对匿名不可见 | 不可见 | ✅ |
| 16 | admin 仍可见（可恢复） | 可见 | ✅ |
| 17 | B 删除 A 的回复 | `403` | ✅ |
| 18 | A 删除自己的回复 | `204` | ✅ |
| 19 | 回复对 B 不可见 | 不可见 | ✅ |
| 20 | 删除不存在的纪传 | `404` | ✅ |
| 21 | 删除不存在的帖子 | `404` | ✅ |
| 22 | 非法 id（`abc`） | `404` | ✅ |
| 23 | 重复删除已软删帖子 | `204`（幂等） | ✅ |

**关键设计**：纪传/编年/新闻是硬删除，讨论区是软删除（契约 §4.5.1 #8 明确「不做硬删除」）。两类都复用 `guardOwnership`，权限规则只写一遍。

回归：W3（28）、W4（35）、W6 定向隐藏（29）、XSS（42）全部通过。

---

## 14. W7 验收记录（`feedbacks` 真表越权 + 状态流转）

> 验收脚本：`scripts/verify-w7-feedback.sh`（每次自动新建测试账号，可重复运行）。
> 环境：本地 `wrangler dev` + 本地 D1；**45 条用例全部通过**。
> 覆盖真实路由、真表、真实中间件，不含桩。

### 14.1 提交侧（`POST /api/feedback`）

| 用例 | 期望 | 结果 |
|---|---|---|
| 匿名提交 | `401` | ✅ |
| `read-only` 提交 | `403` | ✅ |
| `co-creator` 提交 | `201`，`status=open`，`resolved_at=null` | ✅ |
| `admin` 提交 | `201` | ✅ |
| `content` 为空 / 缺失 / 非字符串 | `400` | ✅ |
| `content` 1001 字符 | `400` | ✅ |
| `content` 恰好 1000 字符（边界） | `201` | ✅ |
| 请求体伪造 `user_id: 1` | 落库为**提交者本人 id** | ✅ |

### 14.2 读取侧（`GET /api/feedback`）

| 身份 | 期望 | 结果 |
|---|---|---|
| 匿名 | `401` | ✅ |
| `read-only` | `403` | ✅ |
| `co-creator`（**即便是自己的反馈**） | `403` | ✅ |
| `admin` | `200` + `feedbacks[]` + `total` | ✅ |

| 用例 | 期望 | 结果 |
|---|---|---|
| `?status=bogus` | `400`（**不静默当全量**） | ✅ |
| `?status=open` 返回项均为 open | ✅ | ✅ |
| `?limit=abc` | `400` | ✅ |
| `?limit=1` 生效 | 返回 1 条 | ✅ |

### 14.3 标记侧（`PATCH /api/feedback/:id`）

| 用例 | 期望 | 结果 |
|---|---|---|
| 匿名 / `read-only` / `co-creator` | `401` / `403` / `403` | ✅ |
| `admin` 置 `done` | `200`，`resolved_at` 写入 | ✅ |
| 重复置 `done` | `200`（幂等），**保留首次** `resolved_at` | ✅ |
| 回退 `open` | `200`，`resolved_at` **清空** | ✅ |
| `status` 非法 / 缺失 | `400` | ✅ |
| 不存在 id / 非整数 id / 负数 id | `404` | ✅ |

### 14.4 全链路可演示

提交 → 出现在 `?status=open` 列表 → admin 标记 `done` → 出现在 `?status=done` → 从 `open` 列表消失。✅

### 14.5 前端（`public/feedback.html` + `js/feedback.js`）

用 jsdom + 真实 dev server 渲染真实页面，验证四类身份的三态显隐：

| 身份 | 提交表单 | 管理面板 | 提示区 | 列表条数 |
|---|---|---|---|---|
| 匿名 | 隐藏 ✅ | 隐藏 ✅ | 显示「去登录」✅ | — |
| `read-only` | 隐藏 ✅ | 隐藏 ✅ | 显示「需要共创者」✅ | — |
| `co-creator` | 显示 ✅ | 隐藏 ✅ | 隐藏 ✅ | — |
| `admin` | 显示 ✅ | **显示** ✅ | 隐藏 ✅ | 真实数据渲染 ✅ |

> `feedback.js` 只在 `el()` 构造节点，无 `innerHTML`；反馈正文按 `textContent` 呈现，与全站 XSS 策略一致。

---

## 15. 已知限制（W7 之后）

| # | 限制 | 计划 |
|---|---|---|
| 1 | 反馈列表分页用 offset，新反馈插入会让跨页内容轻微位移 | 可接受，W8 不处理 |
| 2 | 被降权的 admin 在 token 过期前仍能打开反馈页（页面渲染后才 403） | 服务端始终 403，无实际越权；W8 `token_version` 一并收口 |
| 3 | `PATCH /api/content/:type/:id/visibility` 可见性调整仍未实现 | 属 V1.1 可选范围 |

---

## 16. W7 验收记录（内容可见性 + 管理后台）

> 验收脚本：`scripts/verify-w7-visibility.sh`（每次自动新建测试账号，可重复运行）。
> 环境：本地 `wrangler dev` + 本地 D1；**43 条用例全部通过**。

### 16.1 权限

| 身份 | 改可见性 | 结果 |
|---|---|---|
| 匿名 | `401` | ✅ |
| `read-only` | `403` | ✅ |
| `co-creator` | `403` | ✅ |
| `admin` | `200` | ✅ |

### 16.2 **type 白名单（最关键的一条）**

表名永远不来自用户输入，只经 `CONTENT_TYPES` 映射。越界一律 `404`：

| 用例 | 期望 | 结果 |
|---|---|---|
| `type=users` / `posts` / `feedbacks` | `404` | ✅ |
| `type=news;DROP TABLE users` | `404` | ✅ |
| `type=News`（大小写） | `404` | ✅ |
| `type` 为空 | `404` | ✅ |

### 16.3 入参与目标校验

| 用例 | 期望 | 结果 |
|---|---|---|
| `visibility` 非法 / 缺失 / 非字符串 | `400` | ✅ |
| 不存在 id / 非整数 / 负数 | `404` | ✅ |
| 重复设为同值（幂等） | `200` | ✅ |
| `updated_at` 不被改动 | 前后一致 | ✅ |

### 16.4 可见性生效验证

| 场景 | 期望 | 结果 |
|---|---|---|
| `internal` 新闻：匿名列表 | 看不到 | ✅ |
| `internal` 新闻：`read-only` / `co-creator` 列表 | **看得到**（契约 §1.2） | ✅ |
| `internal` 新闻：admin 列表 | 看得到 | ✅ |
| `internal` 纪传详情：匿名 | `404` | ✅ |
| `internal` 纪传详情：`co-creator` | `200` | ✅ |
| `admin_only` 纪传：匿名 / `co-creator` | `404` / `404` | ✅ |
| `admin_only` 纪传：admin | `200` | ✅ |
| 放宽回 `public` 后匿名可见 | `200` | ✅ |
| **对照组**：`public` 纪传详情匿名 `200` | 证明上面的 404 有区分度 | ✅ |

> ⚠️ **测试教训**：最初用 `GET /api/news/:id` 验证新闻可见性，全部「通过」了 —— 但新闻**根本没有单条详情端点**（契约 §4.2 只有列表），任何 id 都返回 404，属于**假阳性**。已改为用列表验证新闻、用详情验证两个 Wiki 栏目，并补了 public 对照组。写越权用例时必须确认「失败路径真的失败」而不是「端点不存在」。

### 16.5 管理后台（`public/admin.html` + `js/admin.js`）

用 jsdom + 真实 dev server 验证（22 条）：

| 身份 | 拒绝提示 | 用户区 | 内容区 | 导航「管理」入口 |
|---|---|---|---|---|
| 匿名 | 显示 ✅ | 隐藏 ✅ | 隐藏 ✅ | 无 ✅ |
| `read-only` | 显示 ✅ | 隐藏 ✅ | 隐藏 ✅ | 无 ✅ |
| `admin` | 隐藏 ✅ | 显示 ✅ | 显示 ✅ | **有** ✅ |

交互验证：角色下拉改值**真实落库**（回查 `/api/me` 确认）；可见性下拉改值**真实落库**（回查列表确认）；请求失败时下拉**回滚**到库中真实值。

---

## 17. 测试数据污染记录（重要教训）

本次开发中，一条测试用例把 `admin@test.local` 的角色真的降成了 `read-only` —— 因为库里当时还有第二个 admin（`admin@example.com`），后端的「不能降级最后一个 admin」保护正确地**放行了**。

这暴露了两个问题：

1. **验收脚本必须可重复运行且不改变共享账号状态**。现已改为用临时账号验证角色变更。
2. 后端的 409 保护逻辑本身是**正确**的（它保护的是「系统里至少有一个 admin」，不是「这个特定账号不能被改」）。

> 已手工恢复 `admin@test.local` 为 `admin`。建议后续验收脚本统一遵守：**只操作本次新建的账号与内容**。

---

## 18. 内容定向隐藏验收记录（契约 §4.8）

> 验收脚本：`scripts/verify-hidden-users.sh`（自动新建测试账号，可重复运行）。
> 环境：本地 `wrangler dev` + 本地 D1；**36 条用例全部通过**。
> 管理页界面另用 jsdom + 真实 dev server 验证 11 条。

### 18.1 权限与白名单

| 用例 | 期望 | 结果 |
|---|---|---|
| 匿名设隐藏 | `401` | ✅ |
| `read-only` 设隐藏 | `403` | ✅ |
| `admin` 设隐藏 | `200` | ✅ |
| `type=users` / `posts` / 注入式串 | `404` | ✅ |

### 18.2 入参与语义

| 用例 | 期望 | 结果 |
|---|---|---|
| `user_ids` 非数组 / 含非整数 / 缺失 | `400` | ✅ |
| 内容不存在 | `404` | ✅ |
| 不存在的 `user_id` | **静默丢弃**，`200`，名单为空 | ✅ |
| 整组覆盖（A→B） | A 恢复可见、B 变为不可见 | ✅ |
| 空数组 | 清除全部隐藏 | ✅ |
| 重复提交同名单 | 幂等 | ✅ |
| `updated_at` | 不被改动 | ✅ |

### 18.3 **列表与详情都必须过滤（最关键）**

> 只过滤列表、漏掉详情，被隐藏者直接 `GET /api/biographies/123` 就能读到全文。

| 身份 | 列表 | 详情 |
|---|---|---|
| 被隐藏者 A：新闻 / 纪传 / 编年 | 不返回 ✅ | 纪传 `404` ✅ / 编年 `404` ✅ |
| 对照组 B | 返回 ✅ | `200` ✅ |
| 匿名（未点名，无身份） | 返回 ✅ | `200` ✅ |
| admin | 返回 ✅ + `hidden_for_user_ids` ✅ | `200` ✅ |

### 18.4 与 visibility 档位叠加（取「或」）

| 场景 | 结果 |
|---|---|
| `internal` + 定向隐藏：A（登录非 admin） | `404` ✅ |
| `internal` + 定向隐藏：B | `200` ✅ |
| `internal`：匿名 | `404`（档位生效）✅ |
| 清除定向隐藏后：A | `200`（`internal` 对登录用户可见）✅ |

### 18.5 管理页界面

| 用例 | 结果 |
|---|---|
| 每行有「对谁隐藏」按钮，面板默认收起 | ✅ |
| 点击展开、按钮变「收起」、渲染出勾选框 | ✅ |
| 勾选并保存 → 服务端名单真的写入 | ✅ |
| 保存后列表顶部出现「对 N 人隐藏」标记 | ✅ |

---

## 19. 部署提醒：改 schema 必须同步跑线上迁移

> 由一次真实事故记录：W8 给 `users` 加了 `token_version` 列并改了登录的 SELECT，
> 但**本地跑了迁移、线上没跑**，导致上线后**登录直接 500**（`no such column`）。
> 症状很有迷惑性：注册能成功（INSERT 不涉及新列）、健康检查正常、读接口正常，
> 只有登录挂掉。

**规则**：任何改动 `schema.sql` 或新增 `migrations/*.sql` 的提交，**必须**同时执行：

```bash
npm run db:migrate:remote     # 线上库跑增量迁移
```

并在部署后**立刻**验证登录：

```bash
curl -s -X POST https://<域名>/api/login \
  -H 'content-type: application/json' \
  -d '{"username":"...","password":"..."}'
```

> 为什么单独验登录：登录是所有功能的前提，而且它恰好是最容易被 schema 变更
> 打挂的接口（要读新列、要走密码校验）。

---

## 20. 新闻编辑验收记录（契约 §4.2 `PUT /api/news/:id`）

> 验收脚本：`scripts/verify-news-edit.sh`（23 条）；界面另用 jsdom 验证 17 条。

| 用例 | 期望 | 结果 |
|---|---|---|
| 匿名 / `read-only` | `401` / `403` | ✅ |
| 他人（非本人、非 admin） | `403` | ✅ |
| 本人 / admin | `200` | ✅ |
| 对已收窄为 `admin_only` 的新闻，非 admin 编辑 | `404`（不泄露存在性） | ✅ |
| `time` 非法 / 纯数字 / `content` 空 / 超 5000 / `visibility` 非法 | `400` | ✅ |
| 不存在 id / 非整数 id | `404` | ✅ |
| 整条覆盖：时间、内容更新，未传的 `location` 归一为 `null` | 正确 | ✅ |
| **`author_id` 不变**（admin 替人改也不改原作者） | 不变 | ✅ |
| **`created_at` 不变** | 不变 | ✅ |
| 编辑写入**旧内容**快照 | `revisions` 有记录 | ✅ |

界面（内联编辑）：

| 用例 | 结果 |
|---|---|
| 本人条目有「编辑」与「删除」按钮 | ✅ |
| 点「编辑」原地变表单，预填原时间/地点/内容/可见性 | ✅ |
| 保存后回填服务端返回的新内容并切回只读 | ✅ |
| 「取消」还原只读且不改数据 | ✅ |
| 他人条目**没有**「编辑」按钮 | ✅ |

### 20.1 顺带修复的一个真实 bug

验收时发现 **admin 拉列表直接 500**（本地库内容一多就复现）：

```
D1_ERROR: too many SQL variables at offset 291
```

原因是 W8 补的定向隐藏里，`loadHiddenUsers` 用
`WHERE type = ? AND content_id IN (?,?,?,…)`，一页 100 条就产生 100+ 个
SQL 变量，超出 SQLite 上限，整个列表接口挂掉。

已改为**一次查该类型的全部隐藏记录**（这张表只有 admin 主动点名才有行，本来就很小），
在内存里分组。这类 bug 在内容量小时测不出来 —— **验收必须跑满一页数据**。

---

## 21. 昵称与作者展示验收记录（契约 §3.3 / §3.3.1）

> 验收脚本：`scripts/verify-nickname.sh`（28 条）；账号页与导航另用 jsdom 验证 10 条。

### 21.1 昵称

| 用例 | 期望 | 结果 |
|---|---|---|
| 未设昵称时 `nickname` | `null` | ✅ |
| 未设昵称时 `display_name` | 用户名 | ✅ |
| `PATCH /api/me { nickname: "Alice" }` | `200`，两者都变 Alice | ✅ |
| 空串（清除） | `200`，`nickname` 回 `null`，`display_name` 回退为用户名 | ✅ |
| 全空格 | 视同空串（清除） | ✅ |
| 1 / 20 字符 | `200` / `200`（边界） | ✅ |
| 21 字符 / 非字符串 / 缺字段 | `400` | ✅ |
| 匿名 `PATCH` | `401` | ✅ |

### 21.2 **作者字段（邮箱已移除）**

> 邮箱登录改为用户名登录后，`users` 表不再有 `email` 列，
> `author_email` 字段已从所有接口响应中**彻底移除**。
> 所有身份看到的作者字段统一为 `{ author_id, author_nickname }`。

| 身份 | `author_nickname` | `author_email` |
|---|---|---|
| 未登录（新闻列表） | ✅ 有 | ❌ **字段不存在** |
| 他人（非 admin，新闻列表） | ✅ 有 | ❌ **字段不存在** |
| 本人 | ✅ 有 | ❌ **字段不存在** |
| admin | ✅ 有 | ❌ **字段不存在** |
| 未登录（纪传**详情**） | ✅ 有 | ❌ **字段不存在** |
| admin（纪传详情） | ✅ 有 | ❌ **字段不存在** |
| 未登录（讨论区） | ✅ 有 | ❌ **字段不存在** |

### 21.3 用户名登录与时间词条（新增验收，110 条全绿）

> 自动化脚本：`scripts/verify-username-time-label.mjs`（Node，替代本机无 bash 的 verify-*.sh）。
> 迁移 0010 起 `time_label` 在**所有时间形态**下都是选填项，`sort_position` 也可用于任何形态；新增 `time_mode`（`exact`/`day`/`range`）与 `range_end`。

| 用例 | 结果 |
|---|---|
| 注册：用户名 3–32 字符，字母/数字/`_`/`-`/`.` | ✅ `201` |
| 注册：重复用户名 | ✅ `409 Username already exists` |
| 注册：过短 / 过长 / 非法字符 / 密码 <8 | ✅ `400` |
| 登录：用户名 + 密码 | ✅ `200`，返回 `{token, user:{id,username,role}}` |
| 登录：用户名大小写混写 | ✅ `200`（`COLLATE NOCASE`，登录不区分大小写） |
| 登录：密码错 / 用户不存在 | ✅ 均为 `401 Invalid username or password`（同一文案，防枚举） |
| 注册 / 登录 / `/api/me` 响应 | ✅ **不含 `email`** |
| 作者字段（新闻 / 帖子 / 管理页用户列表） | ✅ **不含 `author_email`**，含 `author_nickname` |
| 新闻：只传 `time_label` 创建 | ✅ `201`，`time_label` 落库，`time` 用录入时间兜底 |
| 新闻：只传 `time` 创建 | ✅ `201`，`time_label` 为 `null` |
| 新闻：两者同传 | ✅ 都保存（`time` 排序，`time_label` 显示） |
| 新闻：`time_label` 超 50 字 | ✅ `400` |
| 新闻：`time_label` 全空格 | ✅ 视为 `null` |
| 新闻：既无 `time` 也无 `time_label` | ✅ `400`（无排序键 → 拒） |
| 新闻列表排序（无定位时） | ✅ 仍严格按 `time DESC` |
| 新闻：`sort_position=0` 创建 | ✅ `201`，排在列表最前（置顶） |
| 新闻：任何时间形态都可带 `sort_position` | ✅ `201` / `200`（迁移 0010 起不再要求 `time_label`） |
| 新闻：`sort_position` 为小数 / 非数字 / 负数 | ✅ `400` |
| 新闻：`sort_position=1` 编辑 | ✅ `200`，插到第 1 条未定位新闻之后 |
| 新闻：清 `time_label` 但保留 `sort_position` | ✅ `200`，`sort_position` 保留；不带 `sort_position` 保存时归 `null` |
| 新闻：同位置两条 | ✅ 同位置都排在最前，内部按 `time DESC, id DESC` |
| 新闻编辑：改词条 / 清词条 | ✅ `200`，`time_label` 相应更新 / 置空 |
| 模糊时间：`time_mode=day` 创建 | ✅ `201`，`time` 归一为 `YYYY-MM-DDT00:00:00.000Z`，`range_end` 为 `null` |
| 模糊时间：`time_mode=range` 创建 | ✅ `201`，`time` = 区间头一天，`range_end` 保存结束日 |
| 模糊时间：排序按区间头一天 | ✅ 头一天更晚的单天新闻排在区间之前 |
| 模糊时间：`range` 缺 `range_end` / 结束早于开始 | ✅ `400` |
| 模糊时间：`day` 的 `time` 不是 `YYYY-MM-DD` / 不存在日期 | ✅ `400` |
| 模糊时间：`time_mode` 非法值 | ✅ `400` |
| 模糊时间：`day` / `range` 都带 `time_label` | ✅ `201`，词条保存（选填项不分形态） |
| 模糊时间：编辑改形态 `day → range` | ✅ `200`，`time_mode`/`range_end`/`time` 正确改写 |
| 模糊时间：`range` 带 `sort_position=0` | ✅ `200`，列表最前 |
| 模糊时间：列表返回 `time_mode` / `range_end` | ✅ 旧数据默认 `exact`，`range` 行返回 `range_end` |

### 21.4 前端

| 用例 | 结果 |
|---|---|
| 账号页显示昵称输入框、placeholder 提示回退值 | ✅ |
| 保存昵称后服务端生效、写入本地缓存 | ✅ |
| 导航栏显示昵称 | ✅ |

### 21.5 顺带修复的两个测试脆弱点

1. **W7 反馈 27 条 500**：`feedback.js` 漏导入 `authorFieldsOf` —— 又是「改完没跑语法检查」。
2. **W3 的「admin 看到全部」失效**：该断言用 `limit=100` 取第一页再比可见性集合，但库里新闻已有 164 条，`admin_only` 排在 100 条之后取不到。
   已改为**比对 `total`**（admin 不过滤 → total 更大）。这类断言在数据量增长后必然失效，写的时候就不该依赖「第一页包含所有样态」。

---

## 22. 事故记录：feedbacks 表在线上不存在（「管理员看全部反馈 500」）

### 症状

线上 `GET /api/feedback` 返回 `500 Internal Server Error`，本地完全正常。
`wrangler d1 migrations apply` 却报 **`No migrations to apply!`**。

### 根因

`feedbacks` 表**只写在 `schema.sql` 里，没有任何迁移文件会创建它**。

线上库是 W5 部署时用 `db:init:remote`（跑 `schema.sql`）建的，**那时 feedbacks 还不存在**（W7 才加）。之后：

- `schema.sql` 线上再没跑过 → 表永远建不出来
- `migrations/` 里没有对应文件 → `migrations apply` 无活可干
- 本地一直正常 → 因为本地库被 `db:init` 反复重建过

在 D1 Dashboard Console 执行的判定：

```sql
SELECT name FROM pragma_table_info('feedbacks');
-- This query returned no data.   ← 表根本不存在
```

### 修复

新增 `migrations/0005_feedbacks.sql`。老库跑迁移即可追平：

```bash
npm run db:migrate:remote
```

### 同批发现的两个孪生问题

跑一致性检查时又抓到两处**方向相反**的同类缺陷：

| 表 | 问题 | 后果 |
|---|---|---|
| `post_hidden_users` / `reply_hidden_users` | 只在 `migrations/0001`，**`schema.sql` 没有** | **全新库**用 `db:init` 建出来会缺这两张表，讨论区的定向隐藏直接崩 |

已把这两张表补进 `schema.sql`。

### 根治：一致性检查脚本

`scripts/verify-schema-sync.sh`（`npm run verify:schema`，10 条断言）：

- `schema.sql` 里的每张表（除 W1 基线表）**必须有对应迁移**
- `migrations/` 里的每张表**也必须出现在 `schema.sql`**

这两个方向都必须查 —— 漏一个方向，就会有一类环境建不出表。

### 另一个必须记住的约束：`schema.sql` 与 `migrations` 不能同时跑

- **新库**：只跑 `schema.sql`（`db:init`），它已含全部表与列
- **老库**：只跑 `migrations/`（`db:migrate`）

两者同时跑会失败：`schema.sql` 已含 `token_version` / `nickname` 列，再跑
0002/0004 会报 `duplicate column name`；而 0004 又依赖 `users` 表存在，
所以 migrations 也不能脱离 `schema.sql` 独立建库。

| 场景 | 正确命令 |
|---|---|
| 全新部署 | `npm run db:init:remote` |
| 已有库升级 | `npm run db:migrate:remote` |
| 误把两者都跑了 | 见 `docs/operations.md` §4.3.2 |

### 教训

**「本地能跑」不等于「线上能跑」。** 这类缺表问题本地永远测不出来，
因为它需要「一个从未重建过的老库」。W8 时我已因 `token_version` 吃过一次
同样的亏（线上缺列导致登录 500），当时只补了迁移，没去检查**其它表是否也有同样问题**。
这次一并补上了检查脚本，让这类问题在提交前就能被拦住。

---

## 23. admin 发帖不限验收记录（契约 §4.5.1 规则 3.1）

> 背景：用户反馈「为什么 admin 会有发讨论限制」。核实后确认这是**契约设计疏漏**——
> 规则 3 写「任意登录用户均可发帖」，限额一视同仁，没有给 admin 开口子。
> 但限额的目的是防闲聊刷屏，针对普通同学；admin 发的是公告与运营内容，
> 被 3 条/日卡住会连当天的问题都回不了。
>
> 验收脚本：`scripts/verify-admin-quota.sh`（23 条）。

### 23.1 admin 不限

| 用例 | 期望 | 结果 |
|---|---|---|
| admin 连发 5 条（超过普通上限 3） | 全部 `201` | ✅ |
| admin 的 `quota.unlimited` | `true` | ✅ |
| admin 的 `quota.limit` / `remaining` / `reset_at` | 均为 `null` | ✅ |
| admin 的 `quota.used` | **仍如实统计** | ✅ |
| admin 8 个并发发帖 | 全部 `201` | ✅ |

### 23.2 普通用户仍受限（防豁免改宽）

| 用例 | 期望 | 结果 |
|---|---|---|
| 普通用户第 1–3 条 | `201` | ✅ |
| 普通用户第 4 条 | `429` | ✅ |
| 普通用户 `quota.unlimited` | `false` | ✅ |
| 普通用户 `quota.limit` | `3` | ✅ |
| 普通用户 `quota.reset_at` | 有值 | ✅ |

### 23.3 回复始终不计入额度

| 用例 | 期望 | 结果 |
|---|---|---|
| 普通用户额度用尽（`remaining=0`）后回复 | `201` | ✅ |
| 回复后额度不变 | `remaining` 仍为 `0` | ✅ |
| 回复后仍发不了帖 | `429` | ✅ |

### 23.4 实现要点

admin 豁免的写法是**给一个极大的上限**：

```js
const limit = normalizeRole(user.role) === 'admin' ? Number.MAX_SAFE_INTEGER : POST_DAILY_LIMIT
```

**SQL 一字不改**，原子性得以保留。没有为 admin 单写一条不带 `WHERE` 的 INSERT ——
两套语句就是两份逻辑，将来改限额规则只改到一处就会分叉。

`getQuota()` 对 admin 返回 `unlimited: true` 且 `limit/remaining` 为 `null`，
而不是「剩余次数是一个很大的数字」—— 前端会因此显示成
「今日还可发 9007199254740991 条」。「不限」和「还剩很多」在语义上不同。

### 23.5 一个测试脚本的教训

并发测试最初让 8 个 `curl` 同时 `>>` 追加到同一个文件，结果只记录到 3 行，
误判成「只成功 3 条」。实际上库里 8 条都在。

**多个进程同时追加同一文件会互相覆盖**，并发测试必须每个请求写独立文件。

### 23.6 回归：`null <= 0` 把 admin 的发布按钮禁掉了

改完 admin 不限量后，页面出现**自相矛盾**的显示：

```
右上角：发帖不限（今日已发 3 条）
按钮：  今日额度已用完（且被禁用）
```

原因在渲染层：

```js
// 旧代码
const exhausted = quota !== null && quota.remaining <= 0
```

admin 的 `quota.remaining` 是 `null`，而 **JS 里 `null <= 0` 为 `true`**
（隐式转成 0）—— 于是管理员被判定为"额度已用完"。

已改为显式判断：

```js
const exhausted =
  quota !== null && !quota.unlimited &&
  typeof quota.remaining === 'number' && quota.remaining <= 0
```

**教训**：接口验收（POST 一直返回 201）**测不出渲染层的判断错误**。
这类「数据对、显示错」的 bug 必须单独验渲染，
已固化到 `scripts/verify-quota-ui.mjs`（7 条，`npm run verify:quota-ui`）。
以后凡是新增「配额类」字段，都要检查前端怎么用它做布尔判断。

### 23.7 说明：`read-only` 能发讨论是刻意的

常被误认为 bug，这里记一次：

| 内容 | 谁能写 |
|---|---|
| 新闻 / 纪传 / 编年 | 必须 `co-creator+` |
| **讨论区帖子 / 回复** | **任意登录用户（含 `read-only`）** |

理由：`read-only` 限制的是**正式内容**，讨论区是**交流**。新注册用户默认
`read-only`，若连讨论都发不了，他既不能写内容也不能说话，
完全无法参与 —— 很难等到有人给他升权。

3 条/日限额就是配套措施：**放开讨论权限，用配额防刷屏**。
两者是一起设计的，拆开看任何一条都会觉得奇怪。
