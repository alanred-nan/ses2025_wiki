# 班级历史共同记录平台 · 架构提案

## 1. 项目定位

为班级搭建一个**共同维护历史记录**的轻量平台，部署在 `***.alanredclx.top`，包含：

- **首页**：滚动新闻展示 + 栏目导航
- **三个栏目**：新闻事件记录、人物传记（wiki）、事件记录（wiki）
- **编辑能力**：Markdown 编辑、多人共同编辑（先后编辑，非实时）
- **权限体系**：管理员 / 共创者 / 只读用户三级角色 + 内容级可见性

---

## 2. 核心架构

| 角色 | 负责内容 |
|---|---|
| 浏览器前端 | Markdown 编辑、渲染（含 DOMPurify 净化）、页面交互、轮播定时切换等全部用户操作 |
| Cloudflare Worker 后端 | 登录鉴权、**RBAC 权限校验**、**可见性过滤**、数据读写 |


---

## 3. 技术选型

| 层次 | 选型 | 说明 |
|---|---|---|
| 前端托管 | Cloudflare Workers 静态资源（Assets 绑定） | 前端与 API 同一 Worker 域名，免 CORS |
| 后端框架 | Cloudflare Workers + Hono | 轻量路由与中间件，适合极薄 API |
| 登录 | userdo（Durable Objects）或自实现 JWT | 用户名 + JWT；RBAC 需在 JWT 或用户表中携带 `role` |
| 数据库 | Cloudflare D1 | Serverless SQLite |
| Markdown 编辑器 | EasyMDE 或 Toast UI Editor | 前端编辑与渲染 |
| Markdown 解析 | marked.js（或编辑器内置） | 输出 HTML 前必须净化 |
| HTML 净化 | DOMPurify 3.x | 白名单式 Sanitize，拦截 XSS |
| 部署/绑定 | Wrangler + Custom Domain | 自动 DNS 与 SSL |

---

## 4. 权限模型

### 4.1 角色定义

| 角色 | 标识 | 权限说明 |
|---|---|---|
| **管理员** | `admin` | 系统最高权限：可修改其他用户角色；可控制任何内容的可见性（公开 / 仅登录可见 / 仅管理员可见）；可删除违规内容 |
| **共创者** | `co-creator` | 可创建新文章（传记、事件、新闻）；可评论或提交反馈；**只能编辑自己的文章**，不可修改他人文章 |
| **只读用户** | `read-only` | 仅能查看公开内容（登录后可查看内部内容），无任何写入权限 |


### 4.2 权限矩阵

| 操作 | 未登录 | `read-only` | `co-creator` | `admin` |
|---|:--:|:--:|:--:|:--:|
| 读 `public` 内容 | ✅ | ✅ | ✅ | ✅ |
| 读 `internal` 内容 | ❌ | ✅ | ✅ | ✅ |
| 读 `admin_only` 内容 | ❌ | ❌ | ❌ | ✅ |
| 新建文章 | ❌ | ❌ | ✅ | ✅ |
| 编辑**自己**的文章 | ❌ | ❌ | ✅ | ✅ |
| 编辑**他人**的文章 | ❌ | ❌ | ❌ | ✅ |
| 删除内容 | ❌ | ❌ | ❌ | ✅ |
| 设置/修改可见性 | ❌ | ❌ | ❌ | ✅ |
| 修改他人角色 | ❌ | ❌ | ❌ | ✅ |
| 提交反馈 | ❌ | ❌ | ✅ | ✅ |
| 处理反馈（标记已处理） | ❌ | ❌ | ❌ | ✅ |

### 4.3 两条独立的判定轴

权限校验拆成两个正交维度，任何请求都要同时满足：

1. **操作权（Role）**：这个角色能否执行该动作（写 / 删 / 授权）。
2. **归属权与可见性（Ownership & Visibility）**：这条数据是否属于他、是否对他可见。

典型组合：`co-creator` 有"编辑"这一动作权，但仅对 `author_id = 自己` 的记录成立。

---

## 5. 数据模型（D1）

### 5.1 用户表

若自实现 JWT，需要独立用户表；若使用 `userdo`，通常在其 metadata 中扩展 `role` 字段。

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE, -- 3~32 字符，登录标识
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'read-only', -- 'admin' | 'co-creator' | 'read-only'
  created_at TEXT DEFAULT (datetime('now'))
);
```

### 5.2 内容表调整

所有内容表（`biographies`、`event_records`、`news_events`）统一增加两个字段：

1. **`author_id`**：记录创建者，用于判定 co-creator 是否有权修改。
2. **`visibility`**：可见性枚举 —— `public`（所有人）/ `internal`（登录可见）/ `admin_only`（仅管理员）。

```sql
-- 以 biographies 为例，event_records、news_events 同样适用
ALTER TABLE biographies ADD COLUMN author_id INTEGER;
ALTER TABLE biographies ADD COLUMN visibility TEXT DEFAULT 'public';
```

### 5.3 表结构总览

| 表 | 用途 | 关键字段 |
|---|---|---|
| `users` |（V1.1）账号与角色 | `username`、`password_hash`、`role` |
| `news_events` | 新闻事件（首页滚动来源） | `time`、`location`、`content`、`author_id`、`visibility`、`created_at` |
| `biographies` | 人物传记（Markdown 整篇） | `title`、`content`、`author_id`、`visibility`、`updated_at` |
| `event_records` | 事件记录（Markdown 整篇） | `title`、`content`、`author_id`、`visibility`、`updated_at` |
| `revisions` | 保存快照，实现历史版本 | 每次保存插入一条快照 |
| `feedbacks` |（V1.1）共创者 → 管理员反馈 | `user_id`、`content`、`is_resolved`、`created_at` |

**设计观察**：三张主表结构高度对称 —— 新闻事件是**结构化一行一记录**，传记与事件记录是**整篇 Markdown 文档**；V1.1 后三者又统一持有 `author_id` + `visibility`，因此"内容"可抽象为一个逻辑父类型，权限校验中间件可**泛化复用**，不必为三张表各写一套。

---

## 6. API 设计概览

### 6.1 端点清单

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| POST | `/api/signup` | 注册（默认角色 `read-only`） | 否 |
| POST | `/api/login` | 登录，返回 JWT（含 `role`） | 否 |
| GET | `/api/me` | 获取当前用户（含角色） | 是 |
| GET | `/api/news?limit=5` | 获取最新新闻（按可见性过滤） | 否 |
| POST | `/api/news` | 新增新闻事件 | 是 + 角色 |
| GET | `/api/biographies` | 传记列表（按可见性过滤） | 否 |
| PUT | `/api/biographies/:id` | 保存传记全文 | 是 + 归属校验 |
| GET | `/api/events` | 事件记录列表（按可见性过滤） | 否 |
| PUT | `/api/events/:id` | 保存事件记录全文 | 是 + 归属校验 |
| **PATCH** | **`/api/admin/users/:id/role`** |（V1.1）修改用户角色 | **仅 admin** |
| **PATCH** | **`/api/content/:type/:id/visibility`** |（V1.1）设置内容可见性 | **仅 admin** |
| **DELETE** | **`/api/:type/:id`** |（V1.1）删除违规内容 | **仅 admin** |
| **POST/GET** | **`/api/feedback`** |（V1.1）提交反馈 / 列出反馈 | 是（GET 仅 admin） |
| **PATCH** | **`/api/feedback/:id`** |（V1.1）标记反馈已处理 | **仅 admin** |

### 6.2 设计特征

- 读接口（GET）默认公开，但**返回的数据集随身份收窄**（不再是"全量公开"）
- 写接口（POST/PUT/PATCH/DELETE）需 JWT，并按角色 + 归属二次校验
- Markdown 类栏目采用 **PUT 整篇覆盖**，不做字段级 patch，实现最简单
- 状态码语义：`401` 未登录 / `403` 已登录但越权 / `404` 不存在或不可见（推荐，避免信息泄露）

---

## 7. 后端鉴权实现（V1.1）

### 7.1 基础权限中间件

```javascript
// 校验是否登录
const requireAuth = async (c, next) => {
  const user = c.get('user') // 由 JWT 中间件解析出来
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  await next()
}

// 校验是否为管理员
const requireAdmin = async (c, next) => {
  const user = c.get('user')
  if (!user || user.role !== 'admin') {
    return c.json({ error: 'Forbidden: Admin access required' }, 403)
  }
  await next()
}
```

### 7.2 编辑权限校验（归属权）

```javascript
app.put('/api/biographies/:id', requireAuth, async (c) => {
  const id = c.req.param('id')
  const user = c.get('user')

  // 查询文章原作者
  const article = await c.env.DB.prepare('SELECT author_id FROM biographies WHERE id = ?').bind(id).first()
  if (!article) return c.json({ error: 'Not found' }, 404)

  // 权限判断：管理员可以改任何人的，co-creator 只能改自己的
  if (user.role !== 'admin' && article.author_id !== user.id) {
    return c.json({ error: 'Forbidden: You can only edit your own articles' }, 403)
  }

  // 执行更新...
})
```

### 7.3 内容读取可见性过滤（SQL 层）

可见性必须在 **SQL 层**过滤，绝不能"查全量再在前端隐藏"：

- **未登录**：仅 `visibility = 'public'`
- **`read-only` / `co-creator`**：`public` + `internal`
- **`admin`**：不加限制

```javascript
app.get('/api/biographies', async (c) => {
  const user = c.get('user') // 可能为空（未登录）

  let query = 'SELECT * FROM biographies WHERE '

  if (!user) {
    query += "visibility = 'public'"
  } else if (user.role === 'co-creator' || user.role === 'read-only') {
    // read-only 注册用户可以看到 internal
    query += "visibility IN ('public', 'internal')"
  } // admin 不加限制

  // 执行查询...
})
```

### 7.4 实现补充建议

- 可见性过滤逻辑应抽成 `getVisibilityFilter(user)` 与 `guardOwnership(type, id, user)` 两个工具函数，供所有读/写路由复用，避免三张表三套代码出现遗漏。
- **JWT 中的角色是快照**：admin 降级他人角色后，旧 JWT 仍携带旧角色直至过期。建议 JWT 短期有效 + 关键写操作回查 `users.role`，或引入 token 版本号。
- 单条详情接口（`GET /api/:type/:id`）同样要应用可见性规则，否则列表过滤可被详情接口绕过。

---

## 8. 前端 XSS 防御（V1.1 · 关键）

Markdown 由前端渲染，因此**渲染前必须严格净化**，推荐 `DOMPurify`。

### 8.1 引入依赖

```html
<script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.0.6/purify.min.js"></script>
```

> 生产建议：固定版本 + 加 SRI 完整性校验，或直接 self-host，避免 CDN 被篡改或不可达。

### 8.2 安全渲染代码

```javascript
// ❌ 危险做法：直接把解析后的 HTML 塞进 DOM，容易触发恶意脚本
// document.getElementById('content').innerHTML = marked.parse(markdownText);

// ✅ 安全做法：使用 DOMPurify 过滤
const rawHtml = marked.parse(markdownText);
const safeHtml = DOMPurify.sanitize(rawHtml, {
  // 可选：配置允许的标签和属性，更严格
  ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'a', 'p', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'code', 'pre', 'blockquote', 'table', 'tr', 'td', 'th'],
  ALLOWED_ATTR: ['href', 'target']
});

document.getElementById('content').innerHTML = safeHtml;
```

### 8.3 前端鉴权隐藏（仅为体验优化）

后端已拦截，前端仍需根据 JWT 解析出的角色**隐藏无权操作的按钮**（只读用户不显示"编辑"；共创者不对他人文章显示"保存"），以降低误操作与无效请求。**隐藏按钮不等于访问控制。**

### 8.4 XSS 防御补充建议

- 允许 `href` 时需限制协议，仅放行 `http/https/mailto`，屏蔽 `javascript:` 伪协议（DOMPurify 默认已处理，白名单自定义时勿遗漏）。
- 若允许 `target`，须同时注入 `rel="noopener noreferrer"` 防 window.opener 劫持与反向标签页钓鱼。
- 评论、反馈内容等**纯文本输入**一律用 `textContent` 渲染，不经 Markdown 管线，避免扩大攻击面。

---

## 9. 协作模式

- **当前方案：先后编辑（非实时同步）**
  编辑 → 保存整篇 Markdown → D1 覆盖写入 →（可选）插入 `revisions` 快照。
  冲突策略为"后写覆盖"，配合版本快照可回溯。
- **可选升级：实时协作**
  引入 Yjs + Durable Objects（如 `y-durableobjects`），可获得光标级实时同步，但复杂度与成本显著上升；班级规模下**非必需**。

---

## 10. 业务流转补充

共创者与管理员之间的协作通道：

- **表结构**：`feedbacks (id, user_id, content, is_resolved, created_at)`
- **共创者侧**：文章页或独立面板提供简单反馈输入框，提交后落库
- **管理员侧**：后台列表查看反馈，可标记 `is_resolved = 1`
- 反馈列表仅 admin 可读，提交需 `requireAuth` 且角色为 `co-creator`/`admin`

---

## 11. 部署与域名

1. Wrangler 创建 Worker，`wrangler.toml` 配置 `assets`（静态目录）与 `d1_databases`（数据库绑定）。
2. 通过 `wrangler d1 migrations` 执行用户表与 `author_id`/`visibility` 字段的迁移（对已有数据设默认值，如存量内容 `author_id = 首任 admin`、`visibility = 'internal'`）。
3. Cloudflare Dashboard → Workers & Pages → 所选 Worker → Settings → Domains & Routes → Add → Custom Domain → 填写 `***.alanredclx.top`。
4. 前提：`alanredclx.top` 的 NS 已托管在 Cloudflare；Custom Domain 自动处理 DNS 与 SSL 证书。

---

## 12. 成本

- 预计 **0 元/月**（不含域名）。班级规模（日活几十人、日请求数百次、纯文字数据）远低于 Workers / D1 / Durable Objects 免费额度。
- 免费额度的**潜在边界**：请求次数、CPU 时间、D1 读写行数与存储量；一旦引入 Yjs 实时协作，WebSocket 时长与 Durable Objects 会成为新的成本敏感项。

---

## 13. 实施路径

1. Hono + D1 + userdo 搭最小 Worker，验证登录与单表读写。
2. 前端 EasyMDE 编辑页，对接 `GET/PUT` 接口。
3. 首页滚动新闻拉取 `news_events` 最新数据，前端轮播。
4. 绑定 `***.alanredclx.top` 自定义域名。
5. 建 `users` 表并落地 `role`，JWT 载荷携带角色；注册默认 `read-only`。
6. 迁移内容表：补 `author_id`、`visibility`，存量数据回填。
7. 实现 `requireAuth` / `requireAdmin` / 归属校验 / 可见性过滤四件套中间件，并覆盖全部读写路由。
8. 管理端点：角色变更、可见性设置、内容删除。
9. 前端接入 DOMPurify，全部 Markdown 渲染走净化管线。
10. 建 `feedbacks` 表与前后端页面，打通共创者—管理员通道。

---

## 14. 架构评价与风险提示

**优点**
- 极薄后端 + Serverless：零运维、零成本、冷启动快
- 前后端同域：免 CORS、免额外静态托管
- V1.1 后权限两轴分离（角色轴 + 归属/可见性轴），模型清晰、易泛化到新栏目
- 读接口公开、写接口双重校验，兼顾开放浏览与内容安全

**需关注**
- **并发覆盖**：先后编辑为后写覆盖，多人同时编辑会丢失内容，`revisions` 快照是必要兜底（方案原始 SQL 未建该表，需补建）。
---
