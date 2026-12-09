# W1 任务详细拆解 —— 地基：仓库、契约、最小可跑 API

> 依据：`Implementation.md`（落地计划 §3.0 / §3 W1）与 `Structure.md`（架构提案）
> 目标：**两人能各自本地跑起来，并能用 curl 打通「登录 → 读回」一条链路。**
> 容量基线：团队周 5–12h（按 8h 排期）；W1 标准周约 8h，降级周约 5h。

---

## 0. 一页速览

### 0.1 W1 到底要交付什么

| 交付物 | 内容 | 文件/位置 |
|---|---|---|
| 可运行仓库 | 目录骨架、`.gitignore`、README、`wrangler.toml` | 仓库根目录 |
| `schema.sql` | 4 张表一次建对（含 `author_id`、`visibility`） | `schema.sql` |
| `docs/api-contract.md` | 端点、请求/响应 JSON、状态码、错误格式 | `docs/api-contract.md` |
| 可登录 API | `/api/signup`、`/api/login`、`/api/me` + JWT 中间件 | `src/index.js` 等 |
| 前端空壳 | 静态目录、首页占位、三栏目占位、fetch 封装 | `public/` 或 `static/` |

### 0.2 W1 的边界（重要）

- ✅ **只搭「通路」**：账号能登、token 能带、能读回 `/api/me`。
- ❌ **本周不写任何业务逻辑**：不实现新闻/传记/事件的读写接口，不接 EasyMDE，不做 DOMPurify 管线，不做轮播（这些在 W3/W4/W5）。
- ❌ **不写 RBAC 四件套**：`requireAuth`/`requireAdmin` 的完整权限体系在 W2；W1 只做最小 JWT 校验。
- ❌ JWT 只做「能签发 + 能校验」，不做 `token_version`、不做角色回查（W8 收口）。

### 0.3 W1 内部依赖顺序

```
[1] 契约起草(0.5h) ──► [2] 契约敲定/评审(0.5h) ──► 两个人并行开工
                                                    │
                        ┌───────────────────────────┴───────────────────────────┐
                        ▼                                                       ▼
        A 线：环境 + D1 + NS 确认(1h)                          B 线：仓库骨架(0.5h)
              │                                                       │
              ▼                                                       ▼
        schema.sql(1.5h)                                     前端空壳(2h)
              │                                                       │
              ▼                                                       │
        Hono 骨架 + JWT 三端点(2h)                                    │
              │                                                       │
              ▼                                                       ▼
        种子 admin 脚本(0.5h) ────────► 联调：curl / 浏览器 fetch 打通「登录 → /api/me」
```

> 关键路径 = 契约 → 环境/NS → schema → 三端点。**B 线可以被降级周整体顺延**，不影响 A 线；但**契约必须先于一切**。

---

## 1. 任务 T1 🔴 两人一起敲定 API 契约（1h，A+B）

### 1.1 任务定义

在写任何代码之前，把 W1 需要的接口形状**一次性谈透**，写入 `docs/api-contract.md`。契约的内容不能只覆盖 W1 的三个端点，而要为 W2–W4 的端点**预留形状**（否则 W2 一动手就要改契约，8h 里一半耗在反复对齐）。

### 1.2 交付内容

`docs/api-contract.md` 至少应包含：

1. **全局约定**
   - Base path：`/api`
   - Content-Type：请求与响应均为 `application/json; charset=utf-8`
   - 认证方式：`Authorization: Bearer <jwt>`
   - 时间格式：ISO 8601 字符串（如 `2025-01-01T00:00:00Z`），与 D1 `datetime('now')` 对齐
   - 字段命名：`snake_case`（与 D1 列名一致，避免 A/B 两侧做映射）

2. **统一错误格式**
   ```json
   { "error": { "code": "UNAUTHORIZED", "message": "Invalid credentials" } }
   ```
   - 固定 `code` 枚举：`VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `INTERNAL_ERROR`
   - **状态码语义**（来自 Structure.md §6.2）：`401` 未登录 / `403` 已登录但越权 / `404` 不存在或不可见（优先 404，避免信息泄露）

3. **W1 三端点**（必须写全，见下节 §1.3）

4. **W2–W4 端点占位**（只写路径、方法、鉴权要求、请求/响应字段名，不写实现）
   - `GET /api/news?limit=5`、`POST /api/news`（W3）
   - `GET /api/biographies`、`GET /api/biographies/:id`、`PUT /api/biographies/:id`（W4）
   - `GET /api/events`、`GET /api/events/:id`、`PUT /api/events/:id`（W4）
   - `PATCH /api/admin/users/:id/role`（W2 最小子集）
   - V1.1：`PATCH /api/content/:type/:id/visibility`、`DELETE /api/:type/:id`、`POST/GET /api/feedback`、`PATCH /api/feedback/:id`

5. **分页 / 过滤约定**：`limit`、`offset` 的默认值与上限（建议 `limit` 默认 20、上限 100）

### 1.3 W1 三端点的契约建议（可直接采用为起点）

#### POST `/api/signup`

- 鉴权：否
- 请求：
  ```json
  { "email": "a@b.com", "password": "至少8位" }
  ```
- 成功：`201`
  ```json
  { "user": { "id": 2, "email": "a@b.com", "role": "read-only", "created_at": "..." } }
  ```
- 失败：`400 VALIDATION_ERROR`（邮箱格式/密码过短）｜`409 CONFLICT`（邮箱已存在）
- 约定：**注册默认角色固定 `read-only`**（Structure.md §4.1 / §13.5），接口**不接受**客户端传 `role`（防止自我提权）

#### POST `/api/login`

- 鉴权：否
- 请求：
  ```json
  { "email": "a@b.com", "password": "..." }
  ```
- 成功：`200`
  ```json
  { "token": "<jwt>", "user": { "id": 2, "email": "a@b.com", "role": "read-only" } }
  ```
- 失败：`401 UNAUTHORIZED`（**邮箱不存在与密码错误返回同一错误**，避免账号枚举）
- JWT 载荷约定（W1 最小形态）：
  ```json
  { "sub": 2, "email": "a@b.com", "role": "read-only", "iat": 1700000000, "exp": 1700086400 }
  ```
  - `sub` 为用户 id；`role` 为快照（已知局限：降权后旧 token 仍带旧角色，W8 收口）
  - 有效期建议：`exp - iat = 24h`（W1 取长一些便于调试，W8 统一复查）

#### GET `/api/me`

- 鉴权：**是**（`Authorization: Bearer <jwt>`）
- 成功：`200`
  ```json
  { "user": { "id": 2, "email": "a@b.com", "role": "read-only", "created_at": "..." } }
  ```
- 失败：`401 UNAUTHORIZED`（缺 token / token 过期 / 签名不合法）
- 约定：**`/api/me` 必须回查 D1 的 `users` 表**（不要只信 JWT 载荷里的 role），这一条属于 W2 的正式要求，但 W1 就把查询写好成本最低

### 1.4 完成标准

- 文件已在 `main`（或 PR 已开），A、B 各自口头复述一遍「注册→登录→/api/me」的请求与响应，一致即通过。
- 契约变更流程成立：**改契约必须改文档 + 群里 @ 对方**，不允许只在代码里改（Implementation.md §1.3 / §6.2）。

---

## 2. 任务 T2 🔴 环境就绪：Cloudflare 账号、D1 库、Wrangler、`wrangler dev` + NS 状态确认（1h，A）

### 2.1 子任务拆解

| # | 子任务 | 估时 | 说明 |
|---|---|---|---|
| 2.1.1 | 注册/登录 Cloudflare 账号 | 10min | 开启 2FA |
| 2.1.2 | 安装 Wrangler 并登录 | 10min | `npm i -D wrangler`，`npx wrangler login` |
| 2.1.3 | 创建 D1 数据库 | 10min | `npx wrangler d1 create class-history`，拿到 `database_id` |
| 2.1.4 | 配置 `wrangler.toml` | 10min | `name`、`main`、`compatibility_date`、`assets`、`d1_databases` 绑定名 `DB` |
| 2.1.5 | 跑通 `wrangler dev` | 10min | 只要求一个 `return c.text('ok')` 的 hello 路由 |
| 2.1.6 | **确认 `alanredclx.top` 的 NS 是否托管在 Cloudflare** | 10min | 关键风险项 |

### 2.2 `wrangler.toml` 关键字段（参考）

```toml
name = "class-history"
main = "src/index.js"
compatibility_date = "2025-01-01"

[assets]
directory = "./public"
binding = "ASSETS"

[[d1_databases]]
binding = "DB"
database_name = "class-history"
database_id = "<上一步生成的 id>"
```

- 前端与 API 同域（Structure.md §3）：静态资源走 Assets 绑定，免 CORS。
- 绑定名统一用 `DB`，全局代码里写 `c.env.DB`，**不要在 W1 就搞多绑定**。

### 2.3 NS 确认的具体做法

```bash
dig +short NS alanredclx.top        # 或 nslookup -type=NS alanredclx.top
```

- 若返回 `*.ns.cloudflare.com` → ✅ 已托管，记录结论即可。
- 若不是 → **当场处理**（把域名的 NS 改成 Cloudflare 分配的两条 NS，在注册商面板改，生效可能数小时）。
- 为什么放在 W1：若拖到 W5，上线会卡在最后一步（Implementation.md §5 风险表）。

### 2.4 完成标准

- `npx wrangler dev` 启动无报错，浏览器能访问本地 hello 路由。
- `npx wrangler d1 list` 能看到库；`wrangler.toml` 里 `database_id` 已填。
- **NS 结论已记录在 README 或 `docs/api-contract.md` 顶部的「环境备忘」里**（结论：已托管 / 已改 NS，生效时间 xx）。

### 2.5 常见坑

- Wrangler 版本与 `compatibility_date` 不匹配导致的 API 报错 —— 固定 wrangler 版本写入 `package.json`。
- Linux/Windows 下路径分隔符差异 —— `assets.directory` 用相对路径 `"./public"`。
- `wrangler login` 失败多为代理/网络问题，改用 `CLOUDFLARE_API_TOKEN` 环境变量登录。

---

## 3. 任务 T3 ⚪ 建 GitHub 仓库、目录结构、`.gitignore`、README 骨架（0.5h，B）

### 3.1 目录结构建议

```
class-history/
├── .gitignore
├── README.md
├── package.json
├── wrangler.toml
├── schema.sql
├── docs/
│   └── api-contract.md
├── scripts/
│   └── seed-admin.js        # 或 .mjs / .sh
├── src/
│   ├── index.js             # Hono app 入口、路由挂载
│   ├── auth.js              # JWT 签发/校验、密码哈希
│   └── db.js                # D1 访问小封装（可选）
└── public/                  # 静态资源（Assets 绑定）
    ├── index.html           # 首页占位
    ├── news.html            # 栏目占位
    ├── biographies.html     # 栏目占位
    ├── events.html          # 栏目占位
    └── js/
        └── api.js           # fetch 封装（baseURL、错误处理、JWT 存取）
```

### 3.2 `.gitignore` 内容

```
node_modules/
.wrangler/
.dev.vars
*.log
.env
.env.*
!.env.example
.DS_Store
```

> `.dev.vars` 用于本地放 `JWT_SECRET`、`ADMIN_PASSWORD`，**绝不入库**。
> 生产 secret 用 `wrangler secret put JWT_SECRET`。

### 3.3 README 骨架（≥ 4 节）

1. 项目简介（一句话 + 指向 `docs/api-contract.md`）
2. 本地启动（`npm i` → 建库 → 建表 → `wrangler dev`）
3. 环境变量（`JWT_SECRET`、`ADMIN_EMAIL`、`ADMIN_PASSWORD`，说明本地/生产分别怎么设）
4. 协作规范（分支、契约变更、每周对齐 —— 抄 Implementation.md §6 的要点）

### 3.4 分支与保护（Implementation.md §6.1）

- 开仓库后立刻设 `main` 受保护：禁止直接 push，要求 PR + 1 人 review。
- 每人分支命名 `feat/<模块>`，W1 建议：`feat/w1-contract`、`feat/w1-api`、`feat/w1-frontend-shell`。

### 3.5 完成标准

- 两人都能 `git clone` 后按 README 操作；仓库里没有 `.dev.vars`、没有 `node_modules`。

---

## 4. 任务 T4 🔴 写 `schema.sql`（1.5h，A）

### 4.1 核心要求：一次建对，不留 `ALTER`

Implementation.md §3 W1 明确：**含 `author_id`、`visibility` 字段，一次建对，不留 `ALTER`**。
原因：Structure.md §5.2 的 `ALTER TABLE ... ADD COLUMN` 是「给已有生产数据补字段」的路径；W1 是空库，**直接在建表语句里写全**，省掉 W2+ 的迁移风险。

### 4.2 表结构（基准写法，供讨论后定稿）

```sql
-- users
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin','co-creator','read-only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- news_events（结构化一行一记录，首页滚动来源）
CREATE TABLE IF NOT EXISTS news_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  time       TEXT NOT NULL,                 -- 新闻发生时间，ISO 8601
  location   TEXT,
  content    TEXT NOT NULL,
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_news_created ON news_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility);

-- biographies（整篇 Markdown）
CREATE TABLE IF NOT EXISTS biographies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bio_visibility ON biographies(visibility);

-- event_records（整篇 Markdown）
CREATE TABLE IF NOT EXISTS event_records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_event_visibility ON event_records(visibility);
```

### 4.3 需要两人当场拍板的 5 个决策点

| # | 决策点 | 建议 | 影响 |
|---|---|---|---|
| 4.3.1 | `author_id` 是否 `NOT NULL` | **是**（W1 是空库，没有存量回填问题） | 若 `NULL` 则归属校验要额外分支；Structure.md 的 `ALTER` 路径会产生 NULL |
| 4.3.2 | `role` / `visibility` 是否加 `CHECK` 约束 | **是** | 数据库层兜底；同时 W2 的「未知角色降级 read-only」仍需代码层处理（兼容旧数据/外部写入） |
| 4.3.3 | 角色拼写 | **统一 `co-creator`**（带连字符，符合英文构词）。角色枚举仅为 `admin` / `co-creator` / `read-only` 三值，拼写必须与数据库 `CHECK` 约束、JWT 载荷、前端判断逐字一致 | 拼写不一致是 W2 权限全部失效的经典原因；写进契约文档，并由 `schema.sql` 的 `CHECK` 约束兜底 |
| 4.3.4 | `updated_at` 如何更新 | W1 先不自动更新（`UPDATE` 语句里手工带 `updated_at = datetime('now')`） | 用触发器会增加调试成本，暂不做 |
| 4.3.5 | `revisions` 与 `feedbacks` 是否 W1 就建 | **不建**（W7/W8 建），但 `schema.sql` 顶部留注释占位 | 保持 W1 极小；不过 `feedbacks` 的 SQL 可在 W3 的 ⚪ 项里先写好（Implementation.md §3 W3） |

### 4.4 执行方式

```bash
# 本地
npx wrangler d1 execute class-history --local --file=./schema.sql
# 远端（W5 才做，W1 不碰生产）
# npx wrangler d1 execute class-history --remote --file=./schema.sql
```

> 注意：`IF NOT EXISTS` 让脚本可重复执行，但仍需在 README 标明「重复执行不会清数据」。

### 4.5 完成标准

- `wrangler d1 execute ... --local --command=".tables"` 能看到 4 张表。
- `PRAGMA table_info(news_events)` 里能看到 `author_id`、`visibility`。
- B 复核过字段拼写与契约一致（尤其 `co-creator`）。

---

## 5. 任务 T5 🔴 Hono 骨架：`/api/signup`、`/api/login`、`/api/me` + JWT（2h，A）

### 5.1 子任务切片（每片 ≤30min，方便降级周跨周续做）

| # | 子任务 | 估时 | 产出 |
|---|---|---|---|
| 5.1.1 | Hono app 骨架 + `/api/health` 探活 + 统一错误处理器 | 20min | `src/index.js` |
| 5.1.2 | 密码哈希工具（推荐 WebCrypto PBKDF2，零依赖） | 20min | `src/auth.js` |
| 5.1.3 | JWT 签发 + 校验（HS256，WebCrypto HMAC，零依赖） | 40min | `src/auth.js` |
| 5.1.4 | JWT 中间件 `attachUser`（解析 token → `c.set('user', payload)`，**解析失败不报错，交给后面的守卫**） | 15min | `src/auth.js` |
| 5.1.5 | `POST /api/signup` | 15min | 校验 + 默认 `read-only` + 409 处理 |
| 5.1.6 | `POST /api/login` | 20min | 查用户 + 验哈希 + 签 token |
| 5.1.7 | `GET /api/me`（`requireAuth` 最小版 + 回查 D1） | 20min | — |

> **零依赖优先**：Implementation.md §6.6「不引入新依赖」。`hono` 本身是唯一新增依赖；JWT 与 PBKDF2 用 WebCrypto 手写约 60 行，比引入 `jsonwebtoken`（Node 专用、Workers 上要额外适配）更省事。若要省时间，可用 `hono/jwt`（Hono 自带）——**这一条建议在契约阶段就定死**。

### 5.2 关键实现要点

**a) 入口与中间件顺序**

```js
import { Hono } from 'hono'
const app = new Hono()

app.use('/api/*', attachUser)      // 全局解析 token（不强制）
app.post('/api/signup', signup)
app.post('/api/login', login)
app.get('/api/me', requireAuthW1, me)

app.onError((err, c) => c.json({ error: { code: 'INTERNAL_ERROR', message: 'Server error' } }, 500))
app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404))
export default app
```

**b) 密码哈希**

- 用 `crypto.subtle.deriveBits`（PBKDF2-SHA256，迭代 ≥100k）+ 每用户随机 salt。
- 存储格式建议 `pbkdf2$<iterations>$<salt_b64>$<hash_b64>`，单列 `password_hash` 即可，便于日后换算法。
- **禁止**明文或简单 SHA256。

**c) JWT**

- HS256：`crypto.subtle.sign('HMAC', key, header.payload)`。
- 校验必须验 `exp`，且**用常数时间比较**签名（自己手写时容易漏）。
- `JWT_SECRET` 来自 `c.env.JWT_SECRET`（本地 `.dev.vars`，生产 `wrangler secret put`）。
- 缺 `JWT_SECRET` 时**启动即报错**，不要用一个默认字符串兜底（否则上线即漏洞）。

**d) `/api/me` 回查**

```js
const row = await c.env.DB.prepare('SELECT id,email,role,created_at FROM users WHERE id = ?')
  .bind(c.get('user').sub).first()
if (!row) return c.json({ error: { code: 'UNAUTHORIZED', message: 'User not found' } }, 401)
```

- 用户被删 / id 不存在 → 401，不是 404（避免把内部状态暴露成资源语义）。

**e) 错误信息**

- 登录失败统一 `401 UNAUTHORIZED`，消息统一 `"Invalid email or password"`，**不区分「邮箱不存在」与「密码错」**。

### 5.3 完成标准

```bash
# 1) 注册
curl -X POST http://127.0.0.1:8787/api/signup \
  -H 'Content-Type: application/json' \
  -d '{"email":"t1@example.com","password":"pass12345"}'
# 期望 201，role = read-only

# 2) 登录
curl -X POST http://127.0.0.1:8787/api/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"t1@example.com","password":"pass12345"}'
# 期望 200，返回 token

# 3) 带 token 读 /api/me
curl http://127.0.0.1:8787/api/me -H "Authorization: Bearer <token>"
# 期望 200

# 4) 不带 token
curl -i http://127.0.0.1:8787/api/me
# 期望 401

# 5) 重复注册
# 期望 409
```

### 5.4 明确不做（W1 越界项清单）

- ❌ 不做 refresh token / 登出黑名单
- ❌ 不做邮箱验证、找回密码
- ❌ 不做角色回查缓存、`token_version`（W8）
- ❌ 不做 `requireAdmin`、归属校验、可见性过滤（W2）
- ❌ 不做请求体 schema 校验库（手写 3 个 if 足够）

---

## 6. 任务 T6 ⚪ 种子脚本：插入首个 admin 账号（0.5h，A）

### 6.1 为什么必须做（虽然是 ⚪）

没有首个 admin，W2 的 `PATCH /api/admin/users/:id/role` 永远没人能调用 —— 整个权限体系无法启动。**这是「拒绝降级最后一个 admin」保护的反面：系统至少要有一个 admin 的起点。**

### 6.2 要求

- 密码与邮箱**走环境变量**，不硬编码：`SEED_ADMIN_EMAIL`、`SEED_ADMIN_PASSWORD`。
- 幂等：`INSERT ... ON CONFLICT(email) DO NOTHING`，可重复执行。
- 用**与 API 相同的 PBKDF2 逻辑**生成哈希（抽成公共函数，两端共用，避免算法不一致导致登录失败）。
- 角色直接写 `admin`。

### 6.3 实现路径（二选一，建议 A）

**A. SQL + 预计算哈希（推荐）**
```bash
node scripts/seed-admin.mjs   # 打印一条 INSERT 语句
npx wrangler d1 execute class-history --local --file=./seed-admin.sql
```
优点：不依赖 Node 里跑 Workers 环境。

**B. 用 `wrangler d1 execute --command` 直接带参插入**
更短，但哈希要在 Node 侧算好，注意别把明文密码写进 shell history。

### 6.4 完成标准

- `SELECT email, role FROM users;` 显示种子 admin。
- 用种子账号走 T5 的 curl 流程，`/api/me` 返回 `role = "admin"`。

---

## 7. 任务 T7 ⚪ 前端空壳：静态目录、首页占位、三栏目占位、fetch 封装（2h，B）

### 7.1 子任务切片

| # | 子任务 | 估时 | 产出 |
|---|---|---|---|
| 7.1.1 | 静态目录与 4 个 HTML 占位页 | 30min | `public/*.html` |
| 7.1.2 | `js/api.js`：baseURL、"统一错误处理"、JWT 存取 | 50min | 可被所有页面 import |
| 7.1.3 | 首页占位：导航到三栏目 + 新闻区空容器 | 20min | `index.html` |
| 7.1.4 | 登录/注册的最小调用页（或临时表单）打通 T5 三端点 | 20min | 验证链路 |

### 7.2 `js/api.js` 建议接口

```js
// 统一出口，所有页面只认这三个
export async function request(path, { method='GET', body, auth=true } = {})
export function saveToken(token)   // localStorage.setItem('token', ...)
export function getToken()         // 读 token
export function clearToken()       // 登出/401 时清空
export function getUser()          // 解析 JWT payload 的 sub/role（仅用于 UI 隐藏，不做访问控制）
```

关键约定：

- baseURL：同域，直接用相对路径 `/api/...`（免 CORS，Structure.md §3）。
- 统一错误处理：非 2xx 时抛出 `{ status, code, message }`；**401 自动清 token 并跳登录页**。
- `getUser()` 解析 JWT 得到的 role **只用于隐藏按钮**，绝不当访问控制（Structure.md §8.3）。

### 7.3 页面占位内容

- `index.html`：标题「班级历史共同记录平台」+ 新闻滚动区（**空容器 + 注释「W3 接入」**）+ 三栏目导航。
- `news.html` / `biographies.html` / `events.html`：各自标题 + 「建设中」占位。
- 注意标题层级：H1 只出现一次，H2/H3 有序（W5 自检项，W1 就定规矩更省事）。

### 7.4 完成标准

- 浏览器打开首页无 console 报错。
- 在浏览器控制台用 `fetch('/api/login', ...)` + `fetch('/api/me', ...)` 走通同一链路（这是 W1 验收中 B 的部分）。

---

## 8. W1 验收：双人各自独立跑通

### 8.1 A 的验收（curl）

| # | 步骤 | 期望 |
|---|---|---|
| 1 | `wrangler dev` 启动 | 无报错，本地端口可访问 |
| 2 | 注册新用户 | `201`，`role = read-only` |
| 3 | 登录 | `200`，返回 `token` |
| 4 | 带 token 访问 `/api/me` | `200`，返回自己的信息 |
| 5 | 不带 token 访问 `/api/me` | `401` |
| 6 | 篡改 token 的最后一位再访问 | `401` |
| 7 | 重复邮箱注册 | `409` |
| 8 | 登录用错密码 | `401`，且消息与邮箱不存在时**完全一致** |
| 9 | 种子 admin 登录 | `/api/me` 返回 `role = admin` |

### 8.2 B 的验收（浏览器）

同上链路，但用浏览器 `fetch` 完成，并确认：

- `public/js/api.js` 的 `request()` / `saveToken()` / `getUser()` 可正常使用。
- 401 时能自动清 token（手动改坏 localStorage 的 token 验证一次）。

### 8.3 交叉检查（两人互查，30min 内完成）

- **A 查 B**：`api.js` 有没有把 JWT 当访问控制用？有没有把 token 放进 URL？有没有 `innerHTML` 直接插未净化内容（W1 虽无渲染，但骨架里埋了就是隐患）？
- **B 查 A**：`/api/signup` 是否真的忽略客户端传来的 `role`？`JWT_SECRET` 是否只从 env 读？`/api/me` 是否回查了 D1？

---

## 9. 降级周（5h）执行方案

Implementation.md §3 W1 的降级周定义：**只做四件 🔴**（契约、环境+NS 确认、schema、登录三端点），前端空壳顺延到 W2 前半周。

| 顺序 | 任务 | 累计 | 备注 |
|---|---|---|---|
| 1 | T1 契约（1h） | 1h | 不可省，B 即使本周不写代码也要参加 |
| 2 | T2 环境 + NS 确认（1h） | 2h | NS 若需改，可能卡几小时等待，**先发起再干别的** |
| 3 | T4 schema（1.5h） | 3.5h | 含 §4.3 五个决策点讨论，可能超时 → 允许切成「先定字段名，后补索引」 |
| 4 | T5 三端点（2h） | 5.5h | 若只有 5h：**T5 只做登录 + `/api/me`，signup 顺延** |
| 顺延 | T3 仓库骨架 → W2 前半周 | — | 但 `docs/` 目录与 `.gitignore` 至少要 10min 建出来，否则契约没地方放 |
| 顺延 | T6 种子 → 可并入 T5 | — | 没有 admin，W2 就开不了工，**建议不延** |
| 顺延 | T7 前端空壳 → W2 前半周 | — | Implementation.md §3 W3 也留了「前端空壳若 W1 未完成则在此补」的兜底 |

> 降级周的现实判断：5h 里真正紧的是 **契约 + NS + schema** 三件；三端点若来不及时，优先保 `/api/login` + `/api/me`（这两条就能证明「JWT 通路成立」）。

---

## 10. W1 风险与对策

| 风险 | 触发信号 | 对策 |
|---|---|---|
| 契约谈得太细，占掉 2h+ | 1h 后还在争论字段命名 | **只定 W1 三端点 + 错误格式 + 命名约定**，W2+ 端点只写「路径 + 鉴权要求」占位，细节留到 W2 对齐时补 |
| 手写 JWT/PBKDF2 卡住 | 40min 没跑通 | 卡 45min 即换手（Implementation.md §2）；或改用 `hono/jwt`（Hono 自带，不违反「不引入新依赖」精神） |
| `co-creator` 拼写不一致 | W2 权限全失效 | §4.3.3 当场定死，写进契约与 `schema.sql` 的 `CHECK` |
| NS 未托管在 Cloudflare | W5 无法绑域名 | W1 就 `dig NS` 确认，不是则当天改（propagation 要时间） |
| 贪心开始写业务逻辑 | 出现 `GET /api/news` | 守住 §0.2 边界：**W1 不写任何业务逻辑** |
| W1 就没有降级机制 | 本周实际只有 5h | 按 §9 顺序执行，先报工时再定位「标准/降级周」 |
| `JWT_SECRET` 落到仓库 | PR 里出现 `.dev.vars` | `.gitignore` 先于第一次 commit（T3 的顺序也是因此） |

---

## 11. W1 完成定义（DoD，逐项打勾）

- [ ] `docs/api-contract.md` 已合入 `main`，含 W1 三端点 + 错误格式 + W2–W4 端点占位
- [ ] `alanredclx.top` 的 NS 状态已确认并记录
- [ ] `wrangler dev` 可跑；D1 库已建、`wrangler.toml` 已配
- [ ] `schema.sql` 执行后 4 张表齐全，`author_id` / `visibility` 无 `ALTER`
- [ ] `/api/signup`、`/api/login`、`/api/me` 全部按契约返回；`/api/me` 回查 D1
- [ ] 种子 admin 可登录，`role = admin`
- [ ] A 用 curl、B 用浏览器各自走通「注册 → 登录 → /api/me」（§8）
- [ ] 交叉检查完成（§8.3），问题已修
- [ ] `.dev.vars` 未入库；`primary` secret 仅存于本地/Cloudflare
- [ ] README 能让人从零把项目跑起来
- [ ] 对方 review 通过（Implementation.md §7）

---

## 12. 与后续周次的接口（W1 的输出如何被消费）

| W1 产物 | 被谁用 | 注意 |
|---|---|---|
| `docs/api-contract.md` | W2 中间件、W3 新闻表、W4 Wiki 栏目 | 每次变更必须同步文档 + @ 对方 |
| `schema.sql` 的 4 表 | W2（`users.role` 变更）、W3（`news_events`）、W4（`biographies`/`event_records`） | 字段名与 `visibility` 枚举不能改，否则 W2 的 `getVisibilityFilter` 要重写 |
| JWT 中间件 `attachUser` | W2 的 `requireAuth` / `requireAdmin` 直接挂在其后 | W1 的 `attachUser` **必须"解析失败不中断"**，否则 W2 的公开读接口会被误拦 |
| `requireAuth`（W1 最小版） | W2 升级为 RBAC 四件套之一 | 保持同名同签名，W2 只加内部逻辑 |
| `public/js/api.js` | W3 首页列表、W4 编辑页、W5 轮播 | `request()` 签名要稳；W4 接 EasyMDE 时不该改它 |
| 种子 admin | W2 的 `PATCH .../role` 唯一可调用者 | 保证 W2 开局有 admin |

---

## 13. 附：W1 与架构文档条目对照

| W1 任务 | 对应 Structure.md 条目 | 对应 Implementation.md 条目 |
|---|---|---|
| T1 契约 | §6.1 端点清单、§6.2 状态码语义 | §1.3 契约先行、§3 W1 第 1 行 |
| T2 环境/NS | §3 技术选型、§11 部署与域名 | §3 W1 第 2 行、§5 风险表「NS 未托管」 |
| T3 仓库 | §3（Wrangler + D1 + Assets 同域） | §6 协作规范 |
| T4 schema | §5.1 用户表、§5.2 内容表调整、§5.3 表结构总览 | §3 W1 第 4 行（「一次建对，不留 ALTER」） |
| T5 三端点 | §4.1 角色定义（默认 `read-only`）、§6.1、§7.4（JWT 角色是快照） | §3 W1 第 5 行 |
| T6 种子 admin | §4.1 admin 权限起点 | §3 W1 第 6 行 |
| T7 前端空壳 | §3（静态资源 / 免 CORS）、§8.3（前端隐藏≠访问控制） | §3 W1 第 7 行 |

---

## 14. 一句话总结

**W1 不是「写完登录」，而是把「契约、数据、通路、环境」四块地基一次钉死 —— 尤其 `author_id`/`visibility` 与角色拼写 `co-creator`，这两处一旦在 W1 出错，W2–W4 的权限代码会整体返工。**

> 📌 **拼写约定**：本机构中角色拼写固定为 **`co-creator`**（小写、中间一个连字符）。`concept/`、`docs/api-contract.md`、`schema.sql`、`src/` 均已统一。若在旧分支、旧数据库或旧聊天记录里看到拼写不一致的写法，一律视为过时值，以本文档为准。
