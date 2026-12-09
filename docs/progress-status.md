# 项目进度现状（Progress Status）

> 本文档基于仓库 `alanred-nan/ses2025_wiki` 的 `main` 分支实况（提交 `800a4a1`，Merge PR #3 `W1_T1+T2`）与 `concept/` 下三份设计文档对照生成。
> **首次生成：W1 中段（仅 T1/T2 完成）**；**最近更新：T4/T5/T6 落地并验收通过之后**。
> 判断依据 = 仓库里实际存在的文件 + **实际跑通的验收用例**，不采信计划文档中的勾选框。
>
> 设计文档：`concept/Structure.md`（架构提案）、`concept/Implementation.md`（8 周落地计划）、`concept/detailed-W1.md`（W1 逐任务拆解）。

---

## 1. 一句话结论

**W1 的 🔴 核心已全部落地：有人能登录了 —— 「注册 → 登录 → 带 token 读 `/api/me`」全链路由 16 条 curl 用例验证通过。**

剩余为 ⚪ 加分项：前端空壳（T7）未做；远程 D1 未创建（T2 尾巴，仅影响 W5 部署，不影响本地开发）。W2 的 RBAC 现在**可以开工**（`users.role` 与种子 admin 已就位）。

### 1.1 变更记录（相对首次快照）

| 文件 | 变更 |
|---|---|
| `schema.sql` | **新建**。4 表 + 5 索引，`author_id NOT NULL`、`visibility`/`role` 带 `CHECK`、`co-creator` 拼写逐字对齐；`revisions`/`feedbacks` 留注释占位 |
| `src/auth.js` | **新建**。PBKDF2-SHA256（100k 迭代）密码哈希、HS256 JWT 签发/校验、`attachUser`（解析失败不中断）、`requireAuth` 最小版 |
| `src/index.js` | 26 行 → 完整三端点：`/api/signup`、`/api/login`、`/api/me`，统一错误形状 + `onError`/`notFound` |
| `scripts/seed-admin.mjs` | **新建**。env 读 `SEED_ADMIN_*`，复用 `auth.js` 的哈希，幂等 `ON CONFLICT DO NOTHING`，支持 `--run --local` |
| `.gitignore` | 补 `seed-admin.sql`（生成的 SQL 含密码哈希） |
| `package.json` | 新增 `db:seed-admin` 脚本 |
| `README.md` | 目录结构更新 + §3.1 快速跑通流程 |
| `docs/api-contract.md` | §3 改为「T5 已实现」+ §8 新增 16 条验收记录 |

---

## 2. W1 任务进度表

| 任务 | 内容 | 级 | 估时 | 状态 | 证据 / 缺口 |
|---|---|---|---|---|---|
| **T1** | 两人一起敲定 API 契约 | 🔴 | 1h | ✅ **完成** | `docs/api-contract.md` 280+ 行：全局约定、错误码封闭枚举、W1 三端点、W2–W4 端点占位、分页约定、`api.js` 前端约定 |
| **T2** | Cloudflare 账号 / D1 库 / Wrangler / `wrangler dev` + **NS 确认** | 🔴 | 1h | 🟡 **约 85%** | ✅ `wrangler.toml` 已配、wrangler `4.171.0` 固定、本地 `wrangler dev` + 本地 D1 已跑通（`db: ok`）、**NS 已确认托管在 Cloudflare**。❌ **`wrangler login` 未做** → 远程 D1 未创建 → `database_id` 仍是占位（不影响本地，**W5 前必修**） |
| **T3** | GitHub 仓库 / 目录结构 / `.gitignore` / README | ⚪ | 0.5h | ✅ **完成** | 仓库、`.gitignore`（`.dev.vars` + `seed-admin.sql` 均已排除）、`.dev.vars.example`、README（含 §3.1 快速跑通）、main 保护 + PR 流程 |
| **T4** | `schema.sql`（4 表一次建对） | 🔴 | 1.5h | ✅ **完成** | 4 表 + 5 索引；重复执行无报错且不清数据；非法的无连字符写法被 `CHECK` 拦住、`co-creator` 通过；缺 `author_id` 被拒 |
| **T5** | Hono 骨架：`/api/signup`、`/api/login`、`/api/me` + JWT | 🔴 | 2h | ✅ **完成** | 16 条验收全通过（契约 §8）；含防提权、防枚举、篡改/换密钥/过期/用户不存在全部 401；全程无 5xx |
| **T6** | 种子脚本：插入首个 admin | ⚪ | 0.5h | ✅ **完成** | `scripts/seed-admin.mjs` + `npm run db:seed-admin`；admin 登录后 `/api/me` 返回 `role = admin` |
| **T7** | 前端空壳：目录、首页、三栏目、fetch 封装 | ⚪ | 2h | ❌ **未开始** | 仅 `public/index.html` 13 行占位。无 `public/js/api.js`、无三栏目页 |
| **D1** | 讨论区（帖子 + 回复 + 每日限额 + admin 部分隐藏） | 🆕 | 4h | ✅ **完成** | 契约 §4.5 + 验收记录 §9（27 条用例全过）；并发 10 请求恰好 3 条成功；UTC+8 日切正确；隐藏可逆且对普通用户不可见 |
| **W2** | RBAC 四件套 + 角色变更端点 | 🔴 | 4.5h | ✅ **完成** | `ROLE_LEVEL`/`normalizeRole`/`requireAdmin`/`loadCurrentUser`（D1 回查）；`getVisibilityFilter`/`guardOwnership`；`/api/admin/*` 整段挂载；拒降最后一个 admin 用原子 SQL；10 并发下 admin 数仍为 1 |

**图例**：✅ 完成 · 🟡 部分完成 · ❌ 未开始

### 2.1 投入量

| 项 | 工时 |
|---|---|
| 计划 W1 总量 | 8.5h（🔴 核心 6h + ⚪ 加分 2.5h） |
| 已完成（含 T1） | ≈ 6.5h（T1 1h + T2 0.85h + T3 0.5h + T4 1.5h + T5 2h + T6 0.5h） |
| 额外新增：讨论区（D1） | ≈ 4h（契约 0.5h + 表 0.5h + API 2h + 验证 1h） |
| 剩余 🔴 核心 | **0h** —— W1 的 🔴 已清零 |
| 剩余 ⚪ 加分 | T7 前端空壳 2h（可顺延 W2 前半周）+ T2 尾巴 `wrangler login` 0.2h |

> 结论：**W1 标准周目标已达成，降级周目标早已超额完成。** 唯一剩余的 🔴 类工作为 0；剩余功能项是 T7（⚪，可顺延）。
> 另额外落地了**讨论区（D1）**——一个 W1 边界外的业务特性（新表 `posts` / `post_replies` + 4 个端点），已完成并验收。

## 3. 已钉死的设计决策（W1 最重要的产出，不要回退）

这部分比代码更值钱 —— `concept/detailed-W1.md` §14 明确了 W1 的真正目的是「把契约、数据、通路、环境四块地基一次钉死」。

| # | 决策 | 结论 | 落在哪 |
|---|---|---|---|
| 1 | 角色拼写 | **`co-creator`**（带连字符） | 契约 §1.1；`schema.sql` 的 `CHECK` 必须一致 |
| 2 | `author_id` | **`NOT NULL`**（空库，无存量回填问题） | 契约 §7 #2 |
| 3 | `visibility` | 枚举 `public` / `internal` / `admin_only`，默认 `public`，加 `CHECK` | 契约 §1.2 |
| 4 | 可见性收窄 | 未登录 = `public`；登录非 admin = `public + internal`；admin = 不过滤。**必须在 SQL 层做** | 契约 §1.2 / `Structure.md` §7.3 |
| 5 | 注册 | 默认角色固定 `read-only`，**忽略请求体 `role`**，**不返回 token** | 契约 §3.1 |
| 6 | 登录失败 | 「邮箱不存在」与「密码错」响应完全一致（防枚举） | 契约 §3.2 |
| 7 | `/api/me` | **必须回查 D1**，role 以库为准，不信 JWT 载荷 | 契约 §3.3 |
| 8 | 用户不存在 | 返回 `401`，**不是** `404` | 契约 §3.3 |
| 9 | JWT | HS256，`{sub, email, role, iat, exp}`，有效期 24h，`sub` 为数字 id | 契约 §3.5 |
| 10 | role 变更是否作废旧 token | **不作废**（无 `token_version`）→ 因此所有鉴权一律回查 D1，JWT role 仅用于 UI 隐藏 | 契约 §4.1 附注 / §7 #4 |
| 11 | `updated_at` | W1 不用触发器，`UPDATE` 语句手工带 `datetime('now')` | 契约 §4.3 |
| 12 | 建表范围 | W1 只建 4 表；`revisions` / `feedbacks` **不建**（W7/W8），但留注释占位 | `detailed-W1.md` §4.3.5 |
| 13 | 零依赖 | 除 `hono` 外不引入依赖；JWT/PBKDF2 用 WebCrypto 手写（约 60 行），或退化用 `hono/jwt` | `detailed-W1.md` §5.1 |
| 14 | 前端同域 | 静态资源走 Assets 绑定，`/api/...` 相对路径，**不配 CORS** | `wrangler.toml` / 契约 §1 |
| 15 | NS | 已托管 Cloudflare，**W5 可直接绑 `***.alanredclx.top`** | 契约 §0（原计划 §5 风险表里最大的阻塞项已消除） |
| 16 | 讨论区发帖限量 | 每用户每日 **3 条**（`POST_DAILY_LIMIT`），**回复不计入** | 契约 §4.5.1 规则 1 |
| 17 | 「日」的定义 | **UTC+8**（`date(created_at,'+8 hours')`），不用 `localtime`（依赖服务器时区） | 契约 §4.5.1 规则 2 |
| 18 | 讨论区读权限 | **所有人**（含未登录）可读 | 契约 §4.5.1 规则 4 |
| 19 | 部分隐藏语义 | `admin` 可对**单帖或单条回复**置 `is_hidden`；普通用户看到的是**整条消失**而非打码；可逆 | 契约 §4.5.6 |
| 20 | 新增错误码 | `TOO_MANY_REQUESTS`（429）为封闭集合的**唯一配额度码**，仅用于发帖上限 | 契约 §2 / §4.5.7 |
| 21 | 限额并发安全 | 必须**单条原子语句**（`INSERT...SELECT...WHERE count<3`），禁止先查后写 | 契约 §4.5.4；已验证 10 并发恰好 3 条 |

---

## 4. 阻塞与风险（按当前状态重排）

| 风险 | 严重度 | 现状 | 对策 |
|---|---|---|---|
| **Remote D1 未创建** | 🟡 中 | `wrangler login` 未做，`database_id` 是占位 | 本地开发不受影响；**W5 前必须完成**。`wrangler login` 常受代理影响，建议改用 `CLOUDFLARE_API_TOKEN` |
| 前端空壳缺失（T7） | 🟡 中 | `public/js/api.js` 不存在 | W2 的 B 线要写登录页，**契约 §6 已把 `api.js` 形状定死**，直接照做即可；必要时顺延到 W2 前半周 |
| JWT role 快照与 DB 不同步 | 🟢 低（已解决） | W2 起 `requireAuth`/`requireAdmin`/`loadCurrentUser` 一律回查 D1；实测降权后旧 token 立即 403。`posts.js` 原先读 JWT 的缺陷也一并修掉 | W8 可再加 `token_version` 缩短窗口 |
| 手写 PBKDF2/JWT 的正确性 | 🟢 低（已消除） | 已用 13 个专项用例验证：篡改末位 / 改 payload 提权 / `alg=none` / 换密钥 / 过期 / 缺 secret 全部拒绝 | 保留为回归用例，W2 改动 `auth.js` 时重跑 |
| 登录耗时侧信道 | 🟢 低（已缓解） | 用户不存在时也跑一次 PBKDF2 校验，抹平耗时差异 | — |
| `co-creator` 拼写走偏 | 🟢 低（已消除） | `schema.sql` 的 `CHECK` 会硬性拦下历史旧写法 | 派生新表时复制同一 `CHECK` |
| W3 之前的「贪心」 | 🟢 低 | `src/index.js` 仍只有三端点，无任何业务逻辑 | 保持：W2 只加 RBAC 中间件，不加内容表 |

---

## 5. 下一步

### 5.1 W1 收尾（可选，均可顺延）

| 序 | 动作 | 预计 | 负责 | 完成判据 |
|---|---|---|---|---|
| 1 | **T2 尾巴**：`npx wrangler login`（或 API Token）→ `npm run db:create` → 回填 `database_id` | 0.2h | A | `wrangler d1 list` 能看到库；契约 §0 状态改为 ✅ |
| 2 | **T7**：`public/js/api.js`（`request`/`saveToken`/`getToken`/`clearToken`/`getUser`，401 自动清 token）+ `news/biographies/events.html` 占位 + 首页导航 | 2h | B | 浏览器控制台 `fetch('/api/login')` → `fetch('/api/me')` 走通；手动改坏 localStorage token 能自动清空 |
| 3 | **W1 交叉检查**（`detailed-W1.md` §8.3）：A 查 B 是否把 JWT 当访问控制、token 是否进 URL、有无未净化 `innerHTML`；B 查 A 的 signup 是否忽略 `role`、`JWT_SECRET` 是否只从 env 读、`/api/me` 是否回查 D1 | 0.5h | A+B | 三项均无问题 |

> 其中第 3 项中「B 查 A」的部分**已完成**（本次验收用例 3 / 与 §8 第 13 条直接覆盖），只剩「A 查 B」，而 B 的代码（T7）尚未存在。

### 5.2 W2 已完成 → 下一步 W3（新闻表接通）

W2 的四件套与管理端点已交付并验收（契约 §10）。下一步：

1. **W3 🔴**：`GET /api/news`（用 `getVisibilityFilter` 过滤）、`POST /api/news`（`co-creator`+，强制服务端写 `author_id`）
2. **W3 🔴**：把 `requireAuth`/`requireAdmin` 挂到 news 全部路由，并复核有无漏挂
3. **W3 🔴**：首页骨架 + 新闻列表渲染（纯文本，暂不接轮播）
4. **W3 🔴**：针对 `news_events` 真表复测越权
5. **T7 前端空壳**（W1 遗留 ⚪）：`public/js/api.js` + 三栏目占位页 —— 可与 W3 一起做

> 注意：`getVisibilityFilter` 与 `guardOwnership` 已就绪但**尚无业务路由使用**（目前只经单测与临时端点验证过）。W3 接入 news 是它们的首次真实使用，届时需重新确认没有「工具对了但接线错了」的情况。

---

## 6. W2–W8 全局视角

| 周 | 主题 | 里程碑 | 状态 |
|---|---|---|---|
| W1 | 地基与契约 | 有人能登录 | ✅ **🔴 全部达成**（仅剩 T7 前端空壳 ⚪）；另额外交付讨论区 |
| W2 | RBAC 四件套 | 越权全部被拦截 | ✅ **已完成**（越权清单 + 并发竞态全通） |
| W3 | `news_events` 接通 | 内容可写且带权限 | ⬜ 未开始 |
| W4 | 两个 Wiki 栏目 + DOMPurify | XSS 被净化 | ⬜ 未开始 |
| W5 | 上线 | 🚀 对外可用（NS 已就绪；需先补 `wrangler login`） | ⬜ 未开始 |
| W6 | 试用与修复（缓冲周） | 真实反馈消化 | ⬜ 未开始 |
| W7 | `feedbacks` + 管理后台 | 管理闭环完整 | ⬜ 未开始 |
| W8 | `revisions` + 安全收口 | 可交付、可维护 | ⬜ 未开始 |

**最早可用时点**：W5 末（按 8h/周）。

---

## 7. 附：仓库实况清单

```
ses2025_wiki/
├── .dev.vars.example          ✅ JWT_SECRET / JWT_EXPIRES_IN_SECONDS / SEED_ADMIN_*
├── .gitignore                 ✅ 含 .dev.vars、seed-admin.sql
├── README.md                  ✅ 含 §3.1 快速跑通（db:init → seed → dev → curl）
├── package.json               ✅ hono 4.13.23，wrangler 4.171.0 固定，含 db:seed-admin
├── wrangler.toml              ✅ assets→ASSETS，d1→DB（⚠️ database_id 仍为占位）
├── schema.sql                 ✅ T4+D1：6 表 + 9 索引，可重复执行；revisions/feedbacks 注释占位
├── docs/
│   ├── api-contract.md        ✅ T1 + §8 验收记录（16 条）
│   └── progress-status.md     📄 本文件
├── concept/                   ✅ Structure.md / Implementation.md / detailed-W1.md
├── public/
│   └── index.html             🟡 13 行占位（缺 js/api.js 与三栏目页 → T7）
├── scripts/
│   └── seed-admin.mjs         ✅ T6
└── src/
    ├── index.js               ✅ /api/health + signup + login + me + posts + admin 挂载
    ├── auth.js                ✅ PBKDF2 + HS256 JWT + ROLE_LEVEL/normalizeRole/requireAuth/requireAdmin/loadCurrentUser
    ├── rbac.js                ✅ W2：getVisibilityFilter / guardOwnership / CONTENT_TYPES 白名单
    ├── admin.js               ✅ W2：/api/admin/users 列表 + 角色变更（整段 requireAdmin）
    └── posts.js               ✅ D1：讨论区四个端点（已改用统一守卫 + D1 回查）
```

### 7.1 本地复现命令

```bash
npm i
cp .dev.vars.example .dev.vars     # 填 JWT_SECRET（≥16 字符）
npm run db:init                    # 建 4 张表
npm run db:seed-admin              # 种子 admin
npm run dev                        # 默认 8787（若被占用可 --port 8791）
curl http://127.0.0.1:8787/api/health
```
