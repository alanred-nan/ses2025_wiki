# 项目进度现状（Progress Status）

> 本文档基于仓库 `alanred-nan/ses2025_wiki` 的 `main` 分支实况与 `concept/` 下设计文档对照生成。
> **首次生成：W1 中段（仅 T1/T2 完成）**；**最近更新：邮箱登录改为用户名登录 —— 移除 email 列与 author_email；新闻时间支持模糊时间（精确 / 单天 / 区间，按区间头一天排序），时间词条改为每种形态的选填项**。
> 判断依据 = 仓库里实际存在的文件 + **实际跑通的验收用例**，不采信计划文档中的勾选框。
>
> 设计文档：`concept/Structure.md`（架构提案）、`concept/Implementation.md`（8 周落地计划）、`concept/detailed-W1.md`（W1 逐任务拆解）。

---

## 1. 一句话结论

**W1 的 🔴 核心已全部落地；W2 的 RBAC 四件套已验收；W3 的 `news_events` 读写链路已接通权限并通过 28 条真表越权用例。** 同时补上了 W1 遗留的 ⚪ T7 前端空壳（首页新闻列表 + 登录/注册 + 三栏目占位）。

**W4 也已交付：`biographies` / `events` 两个 Wiki 栏目可读可写，单条详情接口的可见性过滤已实测无法绕过，Markdown 渲染经 DOMPurify 净化（42 条 XSS 用例全过）。**

**W6（缓冲周）交付：内容删除（硬/软两种语义）+ 讨论区按用户定向隐藏。**

**W7 已交付：`feedbacks` 反馈闭环打通——共创者提交、管理员筛选与标记已处理，全链路可演示（45 条真表用例全过）。**

**W7 补遗已完成：管理后台上线 —— 网页上可改用户角色、可调内容可见性三档（43 条接口用例 + 22 条界面用例全过）。** 此前用户权限只能靠 curl 改，是个真实缺口。

**W8 已完成（收官）：保存快照、`token_version`、安全响应头、运维/使用/复盘三份文档。**

**W8 补遗：内容定向隐藏 —— 新闻/纪传/编年现在可以「对指定用户隐藏」，补上了与讨论区之间的能力差。**

**后续补齐：新闻内联编辑（此前只能发和删）、编辑器预览样式修复、邮箱登录改为用户名登录（移除 email/author_email），新闻时间支持精确 / 单天 / 区间三种形态，时间词条成为每种形态的选填项。`verify-username-time-label.mjs` 110 条全绿。**

**模糊时间（迁移 0010）：`time_mode`（`exact` / `day` / `range`）+ `range_end`；`range` 按**区间头一天**排序；`time_label` 在所有形态下都是选填项。新闻统一按 `time DESC, id DESC` 排序。**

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
| **T2** | Cloudflare 账号 / D1 库 / Wrangler / `wrangler dev` + **NS 确认** | 🔴 | 1h | ✅ **完成** | `wrangler.toml` 已配、wrangler `4.171.0` 固定、本地 `wrangler dev` + 本地 D1 已跑通（`db: ok`）、NS 已确认托管在 Cloudflare。**远程 D1 已建**（`class-history`，`database_id = c6355436-ea9e-4ffa-a028-2c97abad7b1b`，`wrangler d1 list` 可见）。鉴权走 `CLOUDFLARE_API_TOKEN`（`wrangler login` 在部分网络下会卡住，故弃用） |
| **T3** | GitHub 仓库 / 目录结构 / `.gitignore` / README | ⚪ | 0.5h | ✅ **完成** | 仓库、`.gitignore`（`.dev.vars` + `seed-admin.sql` 均已排除）、`.dev.vars.example`、README（含 §3.1 快速跑通）、main 保护 + PR 流程 |
| **T4** | `schema.sql`（4 表一次建对） | 🔴 | 1.5h | ✅ **完成** | 4 表 + 5 索引；重复执行无报错且不清数据；非法的无连字符写法被 `CHECK` 拦住、`co-creator` 通过；缺 `author_id` 被拒 |
| **T5** | Hono 骨架：`/api/signup`、`/api/login`、`/api/me` + JWT | 🔴 | 2h | ✅ **完成** | 16 条验收全通过（契约 §8）；含防提权、防枚举、篡改/换密钥/过期/用户不存在全部 401；全程无 5xx |
| **T6** | 种子脚本：插入首个 admin | ⚪ | 0.5h | ✅ **完成** | `scripts/seed-admin.mjs` + `npm run db:seed-admin`；admin 登录后 `/api/me` 返回 `role = admin` |
| **T7** | 前端空壳：目录、首页、三栏目、fetch 封装 | ⚪ | 2h | ✅ **完成** | `public/js/api.js`（contract §6 四函数 + `request`，401 自动清 token）+ `ui.js`（全程 `textContent`，无 `innerHTML` 路径）+ `app.css`（橙 `#ffac37`/`#FF8D29`、底色 `#FFFCEF`）+ 首页新闻列表 + 登录/注册页 + `news.html` + 三栏目占位页。导航统一无 `.html` 后缀（Assets 会 307） |
| **D1** | 讨论区（帖子 + 回复 + 每日限额 + admin 部分隐藏） | 🆕 | 4h | ✅ **完成** | 契约 §4.5 + 验收记录 §9（27 条用例全过）；并发 10 请求恰好 3 条成功；UTC+8 日切正确；隐藏可逆且对普通用户不可见 |
| **W2** | RBAC 四件套 + 角色变更端点 | 🔴 | 4.5h | ✅ **完成** | `ROLE_LEVEL`/`normalizeRole`/`requireAdmin`/`loadCurrentUser`（D1 回查）；`getVisibilityFilter`/`guardOwnership`；`/api/admin/*` 整段挂载；拒降最后一个 admin 用原子 SQL；10 并发下 admin 数仍为 1 |
| **W3** | `news_events` 读写 + 中间件接线 + 首页列表 | 🔴 | 4.5h | ✅ **完成** | `src/news.js`：GET 匿名可读但可见性过滤**进 SQL**（`getVisibilityFilter`），POST 需 `co-creator+`（`hasRoleAtLeast`）、`author_id` 只取 D1 回查身份。**28 条真表越权用例全过**（契约 §11），含伪造 `author_id` 、三名份可见性、入参校验、分页、时间归一化、降权后旧 token 立即失效 |
| **W4** | 两个 Wiki 栏目 + XSS 净化 | 🔴 | 6h | ✅ **完成** | `src/wiki.js` 用路由工厂生成两类×4 端点，权限逻辑只写一遍；**单条详情把可见性写进同一条 SQL**（不可见=不存在=404）；PUT 走 `guardOwnership`，`updated_at` 手写；非 admin 不得设 `admin_only`。前端 `public/js/markdown.js`：`marked → DOMPurify → innerHTML` 单一路径 + 白名单 + 链接硬化；编辑/预览双栏 + 保存前二次确认。**35 条真表越权 + 42 条 XSS 用例全过**（契约 §12 / §13） |
| **W7** | `feedbacks` + 管理后台 | 🔴 | 6h | ✅ **完成** | `src/feedback.js`：三个端点，写权限 co-creator+、**读与标记仅 admin**（提交者本人在列表接口上也看不到自己的，契约 §4.6.4）。`resolved_at` 用单条 `UPDATE ... CASE` 判定，重复标记保留首次时间。前端 `feedback.html` + `js/feedback.js`：提交表单 + admin 面板（状态筛选/分页/标记），四类身份三态显隐 jsdom 实测。**45 条真表用例全过**（契约 §14） |
| **W7-补** | 管理后台：用户权限 + 内容可见性 | 🔴 | 2h | ✅ **完成** | `src/content.js`：`PATCH /api/content/:type/:id/visibility`，表名只经 `CONTENT_TYPES` 白名单，type 越界一律 404（含注入式字符串）；不碰 `updated_at`。前端 `admin.html` + `js/admin.js`：用户角色下拉（409 不可降最后一个 admin 时回滚）+ 内容可见性三档切换（新闻/纪传/编年分页列表）。导航「管理」仅 admin 可见。**43 条接口用例 + 22 条 jsdom 界面用例全过**（契约 §16） |
| **W8** | 快照 + 安全收口 + 运维文档 | 🔴 | 5h | ✅ **完成** | `revisions` 表 + 迁移 0002；Wiki 的 PUT 与三类内容的 DELETE 均存**旧内容**快照（只存不展示，静默失败不阻断主流程）。`users.token_version` + JWT `tv`：改角色递增，旧 token 立即 401（重复设同角色不递增，不无故踢人）。安全响应头四项（nosniff / DENY / Referrer-Policy / CSP）。文档：`operations.md`（部署/备份/回滚/排障）、`user-guide.md`、`retrospective.md`。**24 条用例全过** |
| **W8-补** | 内容定向隐藏（按用户） | 🔴 | 2.5h | ✅ **完成** | 此前新闻/纪传/编年只有**角色档位**（public/internal/admin_only），无法表达「除了张三其他人都能看」。新增 `content_hidden_users` 表 + 迁移 0003，沿用讨论区 §4.5.8 的定向静音语义。`PATCH /api/content/:type/:id/hidden` 整组覆盖；**列表与详情都叠加过滤**（只过滤列表 = 被隐藏者直读详情可绕过）。与 visibility 取「或」。管理页每条内容可展开勾选面板。**36 条接口用例 + 11 条界面用例全过** |
| **补** | 新闻内联编辑 | 🔴 | 1.5h | ✅ **完成** | 新闻此前只能发和删、**不能改**（契约 §4.2 只有 GET/POST/DELETE），时间写错只能删了重发、id 与 `created_at` 全部丢失。新增 `PUT /api/news/:id`：走 `guardOwnership`、`co-creator+`、写旧内容快照、**不改 `author_id` 与 `created_at`**。POST/PUT 共用 `readNewsBody` 校验，避免两套口径。前端改为**内联编辑**（新闻无详情端点，跳页还得先造一个）。**23 条接口用例 + 17 条界面用例全过**（契约 §20） |
| **补** | 邮箱→用户名登录 + 新闻时间词条 | 🔴 | 4h | ✅ **完成** | `users` 表移除 `email` 列，新增 `username`（COLLATE NOCASE，3–32 字符）；登录/注册改用用户名；全站 `author_email` 移除，`authorFieldsOf` 只返回 `{author_id, author_nickname}`（空昵称回退用户名）。`news_events` 新增 `time_label`（自定义时间词条，≤50 字），列表显示词条替代时间戳。迁移 0006（users 重建）+ 0007（time_label 列） |
| **补** | 词条新闻插入位置（`sort_position`） | 🔴 | 1.5h | ✅ **完成** | `news_events` 新增可空列 `sort_position`（迁移 0008，迁移 0009 放宽为 `>= 0`，迁移 0010 起不再要求 `time_label`）：`0` = 置顶，正整数 `k` = 插到第 k 条未定位新闻之后，未定位新闻按 `time DESC, id DESC`。首页快速发布与新闻页编辑表单都加「插入位置」下拉（选项由 `positionOptions` 按当前列表生成：「置顶（最前）」值 0、`在第 k 条（…）之后` 值 k，与落点严格一致）。**`verify-username-time-label.mjs` D 段覆盖** |
| **补** | 模糊时间（`time_mode`：exact/day/range） | 🔴 | 3h | ✅ **完成** | 迁移 0010 重建 `news_events`：新增 `time_mode`（`exact`/`day`/`range`，默认 `exact`）与 `range_end`（仅 `range`，`YYYY-MM-DD`）。`time` 始终是排序键：`day` 归一为当天 UTC 零点，`range` 取**区间头一天**（按头一天排序），`range_end` 必须 ≥ 头一天；`time_label` 在**每种形态下都是选填**；`sort_position` 适用于所有形态。前端时间模式下拉改为「精确时间 / 精确到天 / 时间区间」，词条输入框始终可见并标注「（选填）」，列表按形态显示（词条 > 日期 > `起 ~ 止` > 时间戳）。后端 `src/news.js` `readNewsBody` 重写 + `src/content.js` 查询列补齐；`public/js/ui.js` 新增 `formatDay`/`newsTimeText`/`newsTimeMode`/`toDateInput`/`todayDate`/`timeModeSelect`。**`verify-username-time-label.mjs` E 段覆盖，110/110 通过**（契约 §21.3） |
| **修** | feedbacks 表线上缺失 | 🔴 | 1h | ✅ **完成** | 线上「管理员看全部反馈 500」，且 `migrations apply` 报 `No migrations to apply!`。根因：`feedbacks` 只写在 `schema.sql`、**无迁移文件**，线上库是 W5 建的（当时还没这张表）。同批又查出 `post_hidden_users` / `reply_hidden_users` 只存在于迁移、**schema.sql 没有**（全新库会缺表）。已补迁移 0005 + 补齐 schema.sql，并新增 `verify-schema-sync.sh` 双向检查（10 条）。详见契约 §22 |
| **补** | 讨论区 admin 发帖不限 | 🔴 | 1h | ✅ **完成** | 用户反馈「为什么 admin 也有发帖限制」—— 核实为契约设计疏漏：§4.5.1 规则 3 写「任意登录用户均可发」，限额一视同仁。但限额目的是防刷屏，admin 发的是公告/运营内容，被 3 条/日卡住不合理。改为 admin 不限（**SQL 一字不改**，只把上限传成 `MAX_SAFE_INTEGER`，原子性得以保留）；`quota` 对 admin 返回 `unlimited:true`。**co-creator / read-only 仍限 3 条**，回复始终不计入。**23 条用例全过**（契约 §23） |
| **补** | 编辑器预览样式修复 | ⚪ | 0.3h | ✅ **完成** | 预览容器只写了 `md-preview`，漏了 `md-body`，导致 Markdown 元素的排版样式（h1/p/blockquote/code/table）全部不生效 —— 看起来像「实时渲染有误」。新增 `verify-preview-style.mjs`（15 条）防回归 |

**图例**：✅ 完成 · 🟡 部分完成 · ❌ 未开始

### 2.1 投入量

| 项 | 工时 |
|---|---|
| 计划 W1 总量 | 8.5h（🔴 核心 6h + ⚪ 加分 2.5h） |
| 已完成（含 T1） | ≈ 6.5h（T1 1h + T2 0.85h + T3 0.5h + T4 1.5h + T5 2h + T6 0.5h） |
| 额外新增：讨论区（D1） | ≈ 4h（契约 0.5h + 表 0.5h + API 2h + 验证 1h） |
| W2（RBAC 四件套） | ≈ 4.5h |
| W3（`news_events` + T7 前端骨架） | ≈ 4.5h（API 1h + 前端骨架 2h + 验收脚本与修正 1h + 文档 0.5h） |
| W4（两个 Wiki 栏目 + 渲染管线） | ≈ 6h（API 1.5h + 渲染管线 1.5h + 前端两栏目 1.5h + 验收与修正 1h + 文档 0.5h） |
| 累计已投入 | ≈ 25.5h |
| 剩余 🔴 核心（W4 后） | **0h** —— W1–W4 的 🔴 已全部清零 |
| 剩余 ⚪ 加分 | 无（T2 尾巴已于 W5 开工时清零） |

> 结论：**W1–W3 的标准周目标均已达成。** 本迭代额外补完了 W1 遗留的 T7 前端空壳，因此 W4 开工时前后端同时有基准可依托。
> 另需提醒：自 W3 起，`getVisibilityFilter` 已在真实业务路由（`/api/news`）上生效，不再是「工具写好了没人用」。

## 3. 已钉死的设计决策（W1 最重要的产出，不要回退）

这部分比代码更值钱 —— `concept/detailed-W1.md` §14 明确了 W1 的真正目的是「把契约、数据、通路、环境四块地基一次钉死」。

| # | 决策 | 结论 | 落在哪 |
|---|---|---|---|
| 1 | 角色拼写 | **`co-creator`**（带连字符） | 契约 §1.1；`schema.sql` 的 `CHECK` 必须一致 |
| 2 | `author_id` | **`NOT NULL`**（空库，无存量回填问题） | 契约 §7 #2 |
| 3 | `visibility` | 枚举 `public` / `internal` / `admin_only`，默认 `public`，加 `CHECK` | 契约 §1.2 |
| 4 | 可见性收窄 | 未登录 = `public`；登录非 admin = `public + internal`；admin = 不过滤。**必须在 SQL 层做** | 契约 §1.2 / `Structure.md` §7.3 |
| 5 | 注册 | 默认角色固定 `read-only`，**忽略请求体 `role`**，**不返回 token** | 契约 §3.1 |
| 6 | 登录失败 | 「用户名不存在」与「密码错」响应完全一致（防枚举） | 契约 §3.2 |
| 7 | `/api/me` | **必须回查 D1**，role 以库为准，不信 JWT 载荷 | 契约 §3.3 |
| 8 | 用户不存在 | 返回 `401`，**不是** `404` | 契约 §3.3 |
| 9 | JWT | HS256，`{sub, username, role, iat, exp}`，有效期 24h，`sub` 为数字 id | 契约 §3.5 |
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
| ~~Remote D1 未创建~~ | 🟢 已消除 | 库已建、`database_id` 已回填 | —— （保留此行作历史记录） |
| **API Token 泄露面** | 🔴 高（本次新增） | 部署期间 token 曾以明文出现在聊天记录中 | **立即弃用旧 token**；改用 `CLOUDFLARE_API_TOKEN` 环境变量注入，令牌不入库、不入文档、不进聊天。建议 W8 转为 scope 最小的 fine-grained token |
| 前端空壳缺失（T7） | 🟡 中 | `public/js/api.js` 不存在 | W2 的 B 线要写登录页，**契约 §6 已把 `api.js` 形状定死**，直接照做即可；必要时顺延到 W2 前半周 |
| JWT role 快照与 DB 不同步 | 🟢 低（已解决） | W2 起 `requireAuth`/`requireAdmin`/`loadCurrentUser` 一律回查 D1；实测降权后旧 token 立即 403。`posts.js` 原先读 JWT 的缺陷也一并修掉 | W8 可再加 `token_version` 缩短窗口 |
| 手写 PBKDF2/JWT 的正确性 | 🟢 低（已消除） | 已用 13 个专项用例验证：篡改末位 / 改 payload 提权 / `alg=none` / 换密钥 / 过期 / 缺 secret 全部拒绝 | 保留为回归用例，W2 改动 `auth.js` 时重跑 |
| 登录耗时侧信道 | 🟢 低（已缓解） | 用户不存在时也跑一次 PBKDF2 校验，抹平耗时差异 | — |
| `co-creator` 拼写走偏 | 🟢 低（已消除） | `schema.sql` 的 `CHECK` 会硬性拦下历史旧写法 | 派生新表时复制同一 `CHECK` |
| W3 之前的「贪心」 | 🟢 低 | W3 已按计划只接 `news_events` 一张表；`posts`/`biographies`/`event_records` 未新增行为 | W4 才接两张 Wiki 表；`feedbacks`/`revisions` 仍不建 |
| 存储型 XSS（Wiki 正文） | 🟢 低（已缓解） | 后端存原始 Markdown（不做 HTML 过滤），前端唯一注入点是 `renderMarkdown()` → DOMPurify；`public/` 下除该函数外**无其它 innerHTML 写入**。42 条 XSS 用例全过 | 任何新增渲染都必须走 `sanitizeMarkdown()`；改白名单/升级 DOMPurify 后重跑 `node scripts/verify-xss.mjs` |
| vendor 副本与依赖脱钩 | 🟡 中 | `public/vendor/` 是**手动复制**的浏览器构建，`npm i` 不会更新它 | 升级 marked/DOMPurify 时必须同步复制并重跑 XSS 用例（契约 §13.2） |
| 详情接口漏过滤 | 🟢 低（已消除） | W4 已实测：`admin_only` 对未登录/read-only/co-creator 一律 `404`，且与列表口径逐条一致 | 新增任何单条读取端点时，必须复用 `getVisibilityFilter` 写进同一条 SQL |

---

## 5. 近期计划（V1.x）

| 版本 | 内容 | 状态 |
|---|---|---|
| **V1.1** | 修复「新闻等栏目非链接按钮无法交互（如新闻编辑键）」 | ✅ 代码已修复并提交（`92134bd` / `2ed3d71` / `ac57e58`），**⏳ 待部署** |
| V1.2 | 主页上方加鸣谢框 | ✅ 完成（待部署） |
| V1.3 | 纪传页面加到 ses2025_wiki.bkyjx.top 的链接 | ⬜ 未开始 |

### V1.1 详情

**症状**：点新闻的「编辑」等**非链接式按钮**毫无反应；而 `<a href>` 式按钮一切正常。

**根因（两层）**：

1. `news.js` 引用了未导入的 `toDatetimeLocal()`（`92134bd` 已修）→ 回调抛
   `ReferenceError`，浏览器把它吞掉 → 按钮成为死按钮。链接式按钮不走回调，
   所以「只有非链接按钮坏」是这个 bug 最迷惑的特征。
2. 顺带查出的 **D1 绑定参数上限**（`ac57e58` 已修）：D1 每条语句最多绑 100 个
   参数，而代码到处用 `WHERE id IN (?,?,…)`。`GET /api/posts?limit=100` 时
   「100 个 post_id + 1 个 user_id」= 101 → **已登录非 admin 用户整页 500**
   （匿名与 admin 正常，更像随机故障）。同类隐患共 6 处，已全部改为分块查询。

**新增防线**：

- `scripts/verify-button-interactivity.mjs`（24 条）：静态扫「调用了但本文件既没
  导入也没声明」的函数名 + jsdom 逐页点遍所有按钮 + 专项验证「新闻编辑能点出
  表单」。已验证能精确捕获原始 bug。
- `scripts/verify-d1-param-limit.sh`（8 条）：三种身份 × limit=100、回复完整性、
  120/150 个隐藏 id 的写入。已验证回退代码后报 6 条错。
- `ui.js` 加了错误可见化：回调抛错不再静默中断，改为弹 toast 报出原因；
  另有全局 `error` / `unhandledrejection` 监听。

**⏳ 待人工完成**：线上仍是修复前的构建（线上 `/js/ui.js` 无 `toDatetimeLocal`
导出）。需 Cloudflare API Token 执行 `npm run deploy` 才生效。

---

## 5. 下一步

### 5.1 W1/W3 收尾（可选，均可顺延）

| 序 | 动作 | 预计 | 负责 | 完成判据 |
|---|---|---|---|---|
| 1 | ~~T2 尾巴：建远程 D1 + 回填 `database_id`~~ | 0.2h | A | ✅ **已完成** |
| 2 | **W1 交叉检查**（`detailed-W1.md` §8.3）：A 查 B 是否把 JWT 当访问控制、token 是否进 URL、有无未净化 `innerHTML` | 0.5h | A | 三项均无问题（**本次已自查通过**：`getUser()` 仅用于 UI 隐藏；token 只进 Authorization 头；`ui.js` 无 `innerHTML` 路径） |

> T7 前端空壳已于本迭代完成，不再单列为待办。

### 5.2 W5 已完成 → 下一步 W8

W4 的两个 Wiki 栏目与渲染管线已交付并验收（契约 §12 / §13）。下一步：

1. ~~**W5 🔴 远程 D1**：建库 + 回填 `database_id`~~ ✅ **已完成**（库 `class-history`，`database_id` 已回填）
2. **W5 🔴**：`npm run deploy`，远程执行 `schema.sql`（`db:init:remote`），生产环境种子 admin
3. **W5 🔴**：绑定自定义域（NS 已就绪）、验证 SSL、生产环境 `wrangler secret put JWT_SECRET`
4. **W5 🔴**：上线自检（控制台无报错、移动端布局、弱网表现）；**在手机上实测一遍两个 Wiki 栏目**
5. **W5 ⚪**：首页滚动新闻轮播（取 `GET /api/news?limit=5`，前端定时切换，不反复请求）
6. **讨论页**（后端早可用、页面还是占位）：`/api/posts` 列表 + 发布 + 回复 UI

> 提醒：`guardOwnership` 在 W4 已**首次真实使用**并通过「看不清 → 404、改他人 → 403」两条路径的验证，不再是「工具写好了没人用」。
> 另注意：`public/vendor/` 下的 marked/DOMPurify 是**手动复制的浏览器构建**，升级依赖时必须同步复制（契约 §13.2）。

---

## 6. W2–W8 全局视角

| 周 | 主题 | 里程碑 | 状态 |
|---|---|---|---|
| W1 | 地基与契约 | 有人能登录 | ✅ **🔴 全部达成**（仅剩 T7 前端空壳 ⚪）；另额外交付讨论区 |
| W2 | RBAC 四件套 | 越权全部被拦截 | ✅ **已完成**（越权清单 + 并发竞态全通） |
| W3 | `news_events` 接通 | 内容可写且带权限 | ✅ **已完成**（28 条真表越权用例全过；含 T7 前端空壳） |
| W4 | 两个 Wiki 栏目 + DOMPurify | XSS 被净化 | ✅ **已完成**（35 越权 + 42 XSS 用例全过） |
| W5 | 上线 | 🚀 对外可用（NS 已就绪；远程 D1 已建，待建表+部署+绑域名） | 🟡 **进行中** |
| W6 | 试用与修复（缓冲周） | 真实反馈消化 | ✅ **已完成**（删除 + 按用户定向隐藏） |
| W7 | `feedbacks` + 管理后台 | 管理闭环完整 | ✅ **已完成**（45 条真表用例全过） |
| W8 | `revisions` + 安全收口 | 可交付、可维护 | ✅ **已完成** |

**最早可用时点**：W5 末（按 8h/周）。

---

## 7. 附：仓库实况清单

```
ses2025_wiki/
├── .dev.vars.example          ✅ JWT_SECRET / JWT_EXPIRES_IN_SECONDS / SEED_ADMIN_*
├── .gitignore                 ✅ 含 .dev.vars、seed-admin.sql
├── README.md                  ✅ 含 §3.1 快速跑通（db:init → seed → dev → curl）
├── package.json               ✅ hono 4.13.23，wrangler 4.171.0 固定，含 db:seed-admin
├── wrangler.toml              ✅ assets→ASSETS，d1→DB（database_id 已回填）
├── schema.sql                 ✅ T4+D1：6 表 + 9 索引，可重复执行；revisions/feedbacks 注释占位
├── docs/
│   ├── api-contract.md        ✅ T1 + §8 W1 验收（16 条）+ §9 讨论区 + §10 W2 + §11 W3（28 条）
│   └── progress-status.md     📄 本文件
├── concept/                   ✅ Structure.md / Implementation.md / detailed-W1.md / Frontend_page_design.md
├── public/
│   ├── index.html             ✅ 首页：新闻列表 + 快速发布
│   ├── news.html              ✅ 新闻页（分页）
│   ├── login.html             ✅ 登录
│   ├── signup.html            ✅ 注册
│   ├── biographies.html       ✅ 纪传（列表/详情/新建/编辑）
│   ├── events.html            ✅ 编年（同上）
│   ├── discussions.html       ✅ 讨论页（列表/发布/回复）
│   ├── feedback.html          ✅ 反馈页（提交 + admin 面板，W7）
│   ├── admin.html             ✅ 管理后台（用户权限 + 内容可见性，W7）
│   ├── account.html           ✅ 我的账号（改昵称）
│   ├── css/app.css            ✅ 橙色主题 + responsive + Markdown 正文样式
│   ├── vendor/                ✅ marked / DOMPurify 浏览器构建（升级需同步）
│   └── js/
│       ├── api.js             ✅ 契约 §6 四函数 + request（401 自动清 token）
│       ├── ui.js              ✅ 导航 / toast / 安全 el()（无 innerHTML）
│       ├── markdown.js        ✅ marked → DOMPurify → innerHTML（唯一注入点）
│       ├── home.js            ✅ 首页
│       ├── news.js            ✅ 新闻页
│       ├── wiki.js            ✅ 纪传/编年共用逻辑
│       ├── feedback.js        ✅ 反馈页：提交表单 + admin 面板（W7）
│       ├── admin.js           ✅ 管理后台：角色切换 + 可见性切换（W7）
│       ├── account.js         ✅ 我的账号：昵称编辑
│       ├── login.js           ✅ 登录
│       └── signup.js          ✅ 注册
├── scripts/
│   ├── seed-admin.mjs         ✅ T6
│   ├── verify-w3-news.sh      ✅ W3 验收（28 条）
│   ├── verify-w4-wiki.sh      ✅ W4 越权验收
│   ├── verify-w7-feedback.sh  ✅ W7 反馈验收（45 条）
│   ├── verify-w7-visibility.sh ✅ W7 可见性验收（43 条）
│   ├── verify-hidden-users.sh ✅ 内容定向隐藏验收（36 条）
│   ├── verify-news-edit.sh    ✅ 新闻编辑验收（23 条）
│   ├── verify-preview-style.mjs ✅ 编辑器预览样式回归（15 条）
│   ├── verify-nickname.sh     ✅ 昵称与作者字段验收（email 已彻底移除）
│   ├── verify-username-time-label.mjs ✅ 用户名登录 + 时间词条 + 模糊时间（110 条）
│   ├── verify-frontend-pages.mjs ✅ 前端页面冒烟（23 条）
│   ├── verify-quota-ui.mjs    ✅ 讨论区配额 UI 回归（7 条）
│   ├── verify-admin-quota.sh  ✅ admin 发帖不限验收（23 条）
│   └── verify-xss.mjs         ✅ W4 XSS 用例集（42 条）
└── src/
    ├── index.js               ✅ /api/health + signup + login + me + news + posts + admin 挂载
    ├── auth.js                ✅ PBKDF2 + HS256 JWT + ROLE_LEVEL/normalizeRole/requireAuth/requireAdmin/loadCurrentUser
    ├── rbac.js                ✅ W2：getVisibilityFilter / guardOwnership / CONTENT_TYPES 白名单
    ├── news.js                ✅ W3：GET（可见性过滤）/ POST（co-creator+，服务端写 author_id）
    ├── wiki.js                ✅ W4：biographies / events 各 4 端点（列表/详情/新建/PUT）
    ├── admin.js               ✅ W2：/api/admin/users 列表 + 角色变更（整段 requireAdmin）
    ├── posts.js               ✅ D1：讨论区四个端点（已改用统一守卫 + D1 回查）
    ├── feedback.js            ✅ W7：反馈三端点（提交 co-creator+，读/标记仅 admin）
    └── content.js             ✅ W7：内容可见性调整（仅 admin，表名走白名单）
```

### 7.1 本地复现命令

```bash
npm i
cp .dev.vars.example .dev.vars     # 填 JWT_SECRET（≥16 字符）
npm run db:init                    # 建表
npm run db:seed-admin              # 种子 admin
npm run dev                        # 默认 8787（若被占用可 --port 8791）
curl http://127.0.0.1:8787/api/health
bash scripts/verify-w3-news.sh     # W3 验收（需 dev 已在 8791 跑着）
bash scripts/verify-w4-wiki.sh     # W4 越权验收
node scripts/verify-xss.mjs        # W4 XSS 用例集
bash scripts/verify-w7-feedback.sh # W7 反馈验收（45 条）
bash scripts/verify-w7-visibility.sh # W7 可见性验收（43 条）
npm run verify:buttons            # V1.1 按钮可交互性（24 条，无需 dev）
npm run verify:d1-params          # V1.1 D1 参数上限（8 条，需 dev）
bash scripts/verify-all.sh        # 全量回归（565 条）
```

> Windows 本地跑 Wrangler 时若报 `CreateDirectory: 拒绝访问 (miniflare-email-store)`，把 `TMPDIR`/`TMP`/`TEMP` 指到项目内的临时目录即可（见 `scripts/_testenv.sh`）。
