# 运维手册（Operations Runbook）

> 面向：接手这个项目的下一个人。照本文可以从零部署、日常备份、出故障时回滚。
> 目标读者假设：**会敲命令，但没碰过 Cloudflare Workers/D1**。
>
> 最近更新：W8（补齐快照与 token_version 后的运维口径）

---

## 0. 这个系统长什么样

```
浏览器
  │  HTTPS
  ▼
Cloudflare Workers（class-history）
  ├── /api/*        → src/index.js（Hono，鉴权/D1 查询）
  └── 其余路径       → public/ 静态资源（Assets 绑定，同域，无 CORS）
                          │
                          ▼
                    Cloudflare D1（SQLite，库名 class-history）
```

- 一个 Worker 同时提供 API 和前端静态页，**没有单独的前端服务**。
- 数据库是 D1，`database_id = c6355436-ea9e-4ffa-a028-2c97abad7b1b`。
- 线上域名：`history.alanredclx.top`（`wrangler.toml` 的 `routes`）。

---

## 1. 首次部署（从零开始）

### 1.1 准备

```bash
git clone https://github.com/alanred-nan/ses2025_wiki
cd ses2025_wiki
npm ci                     # 用 ci 而非 install，版本严格按 package-lock.json
```

需要：
- Node.js 18+（`npm` 可用）
- 一个 Cloudflare 账号，且域名 NS 托管在 Cloudflare（否则自定义域绑不上）

### 1.2 取得 API Token（**不要用 `wrangler login`**）

`wrangler login` 在部分网络环境下会卡死。改用 API Token：

1. Cloudflare Dashboard → My Profile → API Tokens → Create Token
2. 权限选 **Edit Cloudflare Workers**（含 D1 权限）
3. 把 token 放进环境变量，**不要写进任何文件、不要提交、不要贴在聊天记录里**：

```bash
# Linux/macOS
export CLOUDFLARE_API_TOKEN="你的token"
# Windows PowerShell
$env:CLOUDFLARE_API_TOKEN = "你的token"
```

> ⚠️ 历史教训：部署期间曾有 token 以明文出现在聊天记录里，事后必须吊销重建。
> 如果怀疑泄露，立刻去 Dashboard 删掉那个 token —— 删了立刻失效，比改密码快。

### 1.3 建库与建表

```bash
# 只有全新环境才需要建库（库已存在会报错，跳过即可）
npx wrangler d1 create class-history
# 输出里的 database_id 要回填到 wrangler.toml 的 [[d1_databases]]

# 全新库：一次建全部表
npm run db:init:remote

# 已有库（只是升级代码）：只跑增量迁移
npm run db:migrate:remote
```

**怎么判断用哪个？**

| 情况 | 命令 |
|---|---|
| 空库，第一次建 | `npm run db:init:remote` |
| 库已有数据，升级版本 | `npm run db:migrate:remote` |

> 两者都不要重复跑错：`schema.sql` 全是 `IF NOT EXISTS`，重复执行**不会清数据**，但也不会帮你加新列；`migrations/` 下的文件由 wrangler 记录哪些已经跑过，重复执行会自动跳过。

> ⚠️ **登录方式迁移（0006）是一次性、不可逆的结构变更**：
> `users.email` 被 `users.username` 取代，旧用户名由邮箱 `@` 前缀推导。
> 迁移前**务必**先 `npm run db:export` 备份；迁移后旧账号的登录标识变成推导出来的用户名
> （大小写不敏感，重复的会追加 `_<id>`），请提前告知使用者。
> 迁移 0007 只是给 `news_events` 加一列 `time_label`，无风险。
> 迁移 0008 再给 `news_events` 加一列 `sort_position`（插入位置，可空），同样无风险。
> **迁移 0010 会重建 `news_events` 表**：加上 `time_mode`（`exact`/`day`/`range`，默认 `exact`）与 `range_end`（可空），
> 并把已有的 `time_label` / `sort_position` 原样保留；旧数据全部记为 `exact`，无需数据处理，但**依然会 DROP 旧表**，
> 执行前照例 `npm run db:export` 备份。
> **迁移 0011 会重建 `news_events` 表**：删除 `sort_position`（排序位置功能下线），表结构对齐 `schema.sql`。
> 它采用「先 stage 再重建」的两段式，只引用两种源结构共有的列，因此能同时处理：
>   · 正常的 0010 结构（有 `time_mode`）；
>   · **线上遗留结构**（2026-12 事故：`news_events` 被迁移流程之外的手工 SQL 改写过，
>     没有 `time_mode`、`range_end NOT NULL`、`time` 是日期串、带 `sort_position`）——
>     直接跑旧版 0011 会报 `no such column: time_mode`。
> 遗留数据的映射：`range_end = time` → `time_mode='day'`；`range_end ≠ time` → `'range'`；
> `time` 是 10 位日期串 → 补成 `YYYY-MM-DDT00:00:00.000Z`；`sort_position` 直接丢弃。
> 本地可复现演练：`npm run verify:migration:0011`（建库 → 造遗留结构 → 跑真实迁移 → 校验）。
> **任何改了 `src/news.js` 字段的版本，部署前务必先跑 `npm run db:migrate:remote`** ——
> 少了新列，接口会在 SQL 层直接报错，前端就表现为满屏「加载失败：Server error」。

### 1.4 生产密钥

```bash
npx wrangler secret put JWT_SECRET
# 粘贴一个 ≥32 字符的随机串，例如：
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 可选：覆盖 JWT 有效期（秒），不设则 24h
npx wrangler secret put JWT_EXPIRES_IN_SECONDS
```

> ⚠️ `JWT_SECRET` 缺失时服务会**直接报错**，不会用默认值兜底（防止上线即是漏洞）。
> 更换 `JWT_SECRET` 会让**所有人**的 token 立即失效，需要重新登录。

### 1.5 种子管理员

```bash
# 设置种子账号信息（仅本地执行时读取）
export SEED_ADMIN_USERNAME="admin"
export SEED_ADMIN_PASSWORD="一个强密码"

# 生成 SQL 并直接对远程库执行
node scripts/seed-admin.mjs --run
# 想先看 SQL 不执行：node scripts/seed-admin.mjs
```

脚本是幂等的（`ON CONFLICT DO NOTHING`），重复执行不会覆盖已有账号。

### 1.6 部署

```bash
npm run deploy
```

首次部署会自动：
- 发布 Worker
- 上传 `public/` 静态资源
- 按 `wrangler.toml` 的 `routes` 创建自定义域并签发 SSL（可能需要几分钟）

### 1.7 上线自检清单

```bash
# 1. 探活（db 字段必须是 ok）
curl -s https://history.alanredclx.top/api/health

# 2. 安全响应头是否生效
curl -sI https://history.alanredclx.top/api/health | grep -iE 'x-content-type|x-frame|content-security'

# 3. 页面能打开（依次试：/ /news /biographies /events /discussions /feedback /admin）
curl -s -o /dev/null -w '%{http_code}\n' https://history.alanredclx.top/

# 4. 管理员能登录
curl -s -X POST https://history.alanredclx.top/api/login \
  -H 'content-type: application/json' \
  -d '{"username":"你的用户名","password":"你的密码"}'
```

浏览器端再手工确认：控制台无红色报错、手机能正常浏览、登录后能发帖。

---

## 2. 日常运维

### 2.1 查看日志

```bash
npx wrangler tail                    # 实时日志（含 console.error）
npx wrangler tail --status error     # 只看错误
```

或在 Dashboard → Workers → class-history → Logs（已开启 `[observability]`）。

### 2.2 备份数据库（**定期做**）

```bash
# 导出整个远程库到 SQL 文件
npm run db:export                    # → backup.sql

# 只导出某张表（wrangler 的 export 支持 --table）
npx wrangler d1 export class-history --remote --table=users --output=users-backup.sql
```

**建议节奏**：每次要跑破坏性操作（批量改数据、改 schema）前，先导一份。

备份文件里有用户的 `password_hash`，**不要提交到仓库、不要传到公开网盘**。

### 2.3 恢复

```bash
# 注意：--file 执行的是 SQL 语句，备份文件里含 CREATE TABLE/INSERT
npx wrangler d1 execute class-history --remote --file=./backup.sql
```

> ⚠️ 恢复到**非空库**会出现大量 `UNIQUE constraint failed`。恢复前应先建一个空库
> 或清空目标表。最安全的做法是恢复到新库、验证无误后再切 `database_id`。

### 2.4 查快照（误删/误改的救命通道）

W8 起，每次保存和删除都会在 `revisions` 表留一份**旧内容**快照。**没有 UI**，用 SQL 查：

```bash
# 看某篇纪传的全部历史
npx wrangler d1 execute class-history --remote \
  --command="SELECT id, title, content, author_id, created_at
               FROM revisions
              WHERE type='biographies' AND content_id=42
              ORDER BY id DESC"

# 看最近 20 条全站改动痕迹
npx wrangler d1 execute class-history --remote \
  --command="SELECT type, content_id, title, created_at FROM revisions ORDER BY id DESC LIMIT 20"
```

**恢复某篇内容**（把某个快照写回主表）：

```bash
# 1. 先确认要恢复的是哪一条快照
npx wrangler d1 execute class-history --remote \
  --command="SELECT id, content FROM revisions WHERE type='biographies' AND content_id=42 ORDER BY id DESC LIMIT 1"

# 2. 手工 UPDATE 回去（把 <快照内容> 替换成上一步看到的 content）
npx wrangler d1 execute class-history --remote \
  --command="UPDATE biographies SET content='<快照内容>', updated_at=datetime('now') WHERE id=42"
```

`type` 取值：`news` / `biographies` / `events`。
注意 `articles` 的 id 是**各表独立自增**的，同 id 在两张表里是不同的东西 ——
查快照时 `type` 条件不能省。

### 2.5 额度与用量

```bash
npx wrangler d1 list          # 看库与规模
npx wrangler deployments list # 看发布历史
```

Dashboard → Workers & Pages → class-history → Metrics 可看请求量/错误率。
免费额度（截至撰写时）：Workers 10 万请求/天、D1 500 万行读/天 + 10 万行写/天。
这个班级项目的量级远低于上限，**除非被刷**。

---

## 3. 回滚

### 3.1 回滚代码

```bash
# 看历史版本
npx wrangler deployments list

# 回滚到某个版本
npx wrangler rollback [deployment-id]
```

或本地切到正确的 commit 重新 `npm run deploy`：

```bash
git log --oneline -10
git checkout <正确的commit>
npm run deploy
```

### 3.2 回滚数据库结构

**没有自动回滚。** D1 的迁移是单向的（`migrations/` 只向前）。所以：

- 跑迁移前先 `npm run db:export` 备份。
- 迁移一旦执行，靠备份文件恢复。

### 3.3 紧急止血

| 症状 | 处置 |
|---|---|
| 全站 500 | 先看 `wrangler tail`。若报语法/模块错误 → `wrangler rollback` 回上一个版本 |
| 疑似被盗刷 | Dashboard → 临时关掉自定义域路由，或加 Cloudflare WAF 规则 |
| 密钥泄露 | `wrangler secret put JWT_SECRET` 换新值 → 所有人重登 |
| 误删内容 | 查 `revisions` 恢复（见 §2.4） |

---

## 4. 常见故障与排查

### 4.1 本地 `wrangler dev` 报 `CreateDirectory: 拒绝访问 (miniflare-email-store)`

Windows 下 miniflare 的临时目录权限问题。把临时目录指到项目内：

```bash
source scripts/_testenv.sh    # 已封装，之后所有命令自动继承
```

### 4.2 本地 8791 端口被占用 / 请求超时

多半是**残留的 workerd 进程**在抢端口（表现为 `curl` 一直超时、`netstat` 看到两个 PID 都在 LISTENING）：

```powershell
# Windows：清掉所有 workerd 与 wrangler 父进程
Get-CimInstance Win32_Process -Filter "Name='workerd.exe'" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*wrangler*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

### 4.3 反馈/其他接口突然全部 500

**先怀疑代码没编译通过**。所有路由共用一个 Worker 入口，一处语法错误（例如重复
`import` 同一符号）会让**全站接口**一起 500，而不只是某一个接口。

```bash
npx wrangler dev --port 8791     # 看启动输出里有没有 ERROR
# 或
for f in src/*.js; do node --check "$f"; done
```

### 4.3.1 **只有登录 500，其他都正常**（真实事故）

**这是最容易被误判的一种**：健康检查 200、列表 200、**注册还能成功**，只有登录 500。

原因是**代码已含新列，但线上库没跑迁移**。登录的 `SELECT` 读了新列，报
`no such column`，被 `onError` 兜成 `INTERNAL_ERROR`。

为什么注册不受影响：注册的 `INSERT` 没用到新列。

**处置**：

```bash
npm run db:migrate:remote       # 补跑增量迁移
curl -s -X POST https://<域名>/api/login -H 'content-type: application/json' \
  -d '{"username":"...","password":"..."}'
```

**预防**：任何碰 `schema.sql` / `migrations/` 的提交，部署后**第一件事就是验登录**。
已写入 `docs/api-contract.md` §19。

### 4.3.2 **报 `No migrations to apply!` 却确实缺表/缺列**（真实事故）

这是最坑的一类：迁移工具说没活可干，但数据库结构确实不对。

**症状**：
- 某个接口 500，其他都正常
- `wrangler d1 migrations apply --remote` 输出 `No migrations to apply!`

**原因**：该表/列**只写在 `schema.sql` 里，没有对应迁移文件**。
线上库是首次部署时跑的 `schema.sql`，而那个功能是后加的。

**如何确认**（D1 Dashboard → Console）：

```sql
-- 表是否存在
SELECT name FROM pragma_table_info('feedbacks');
-- This query returned no data.  ← 就是表不存在

-- 列出全部表
SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;
```

**如何修**：
1. 给缺的表/列补一个 `migrations/00NN_xxx.sql`
2. `npm run db:migrate:remote`
3. 或临时救急：在 Dashboard Console 直接执行 `CREATE TABLE IF NOT EXISTS ...`

**如何预防**：提交前跑 `npm run verify:schema`。
它双向检查：`schema.sql` 里的表要有迁移，`migrations` 里的表也要在 `schema.sql` 里。

### 4.3.3 误把 `schema.sql` 和 `migrations` 都跑了

两者是**互斥**的两条路：

| 场景 | 只能用 |
|---|---|
| 全新库 | `schema.sql`（已含全部表与列） |
| 已有库升级 | `migrations/` |

两个都跑会报：

```
duplicate column name: token_version
```

因为 `schema.sql` 里 `users` 已含 `token_version` 与 `nickname`，
而 0002 / 0004 是给**旧库**补这两列的 `ALTER TABLE`。

反过来，**只跑 migrations 也建不出库** —— 没有任何迁移创建 `users` 表，
它们都是对 `schema.sql` 建的基线表做增量。

如果真的弄脏了本地库，最干净的做法是删掉重建：

```bash
rm -rf .wrangler/state/v3/d1
npm run db:init
npm run db:seed-admin
```

### 4.4 用户改完角色后说自己"权限没变"

W8 起改角色会**作废旧 token**（`token_version` +1），对方会收到 `401`。
让他**重新登录**即可。前端 `api.js` 在遇到 401 时会自动清 token。

### 4.5 反馈页提交报 500 / 页面白屏

- 提交 500：看 `wrangler tail`，多半是 `feedbacks` 表没建（`npm run db:migrate:remote`）。
- 页面白屏：浏览器控制台看报错。若提示 `Cannot access 'xxx' before initialization`，
  说明模块顶层有 TDZ 问题（在 `const` 声明之前就调用了函数）。

---

## 5. 回归验收

改动后跑全量回归（需要本地 dev 跑在 8791）：

```bash
npx wrangler dev --port 8791 &
npm run verify:all
```

当前基线：**416 条用例全绿**（schema 一致性 10 / W8 快照+token 24 / 内容定向隐藏 36 /
新闻编辑 23 / 预览样式 15 / 昵称与作者字段 30 / 用户名登录 + 时间词条 58 /
前端页面冒烟 23 / W7 反馈 45 / W7 可见性 43 / W3 29 / W4 35 / W6 定向隐藏 29 /
W6 删除 27 / XSS 42 / 讨论区配额 UI 7）。

> 本机若没有 bash，`scripts/verify-*.sh` 无法直接跑；此时至少跑三个 Node 套件：
> `node scripts/verify-username-time-label.mjs`、
> `node scripts/verify-frontend-pages.mjs`、
> `node scripts/verify-quota-ui.mjs`（后者需 `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` 指向本地种子账号）。

单个套件：

```bash
npm run verify:schema      # schema.sql 与 migrations 一致性（务必先跑这个）
npm run verify:w8          # 快照 + token_version
npm run verify:hidden      # 内容定向隐藏（按用户）
npm run verify:w7          # 反馈
npm run verify:w7:visibility
npm run verify:w3
npm run verify:w4
npm run verify:w6          # 定向隐藏
npm run verify:w6:delete
npm run verify:xss
```

> 验收脚本会自动新建测试账号与内容，**可重复运行**。它们不会改动种子 admin 的角色。

---

## 6. 安全基线（每次改动后自查）

| 检查项 | 期望 | 怎么看 |
|---|---|---|
| JWT 密钥 | 生产用 `secret put`，不写进 `wrangler.toml` | `npx wrangler secret list` |
| token 不进 URL | 只放 `Authorization` 头 | `grep -rn 'token' public/js/` |
| 权限回查 D1 | 不信任 JWT 里的 `role` | `grep -n 'loadCurrentUser' src/*.js` |
| innerHTML | 只有 `markdown.js` 一处，且过 DOMPurify | `grep -rn innerHTML public/js/` |
| SQL 表名 | 只经白名单映射，不拼用户输入 | `grep -n 'CONTENT_TYPES' src/rbac.js` |
| 安全响应头 | 四项都在 | `curl -sI <域名>/api/health` |
| 错误不回显堆栈 | 统一 `"Server error"` | `src/index.js` 的 `onError` |
| 依赖来源 | 前端库自托管在 `public/vendor/`，无 CDN | `grep -rn 'https://' public/*.html` |
| 新增表/列 | 必须同时有迁移文件 | `npm run verify:schema` |

---

## 7. 联系与交接

- 契约（改行为前必须先改）：`docs/api-contract.md`
- 进度与设计取舍：`docs/progress-status.md`
- 复盘与 V2 候选：`docs/retrospective.md`
- 用户说明：`docs/user-guide.md`

**改动流程**：改契约 → 改代码 → 跑 `npm run verify:all` → 更新进度文档 → 提交。
