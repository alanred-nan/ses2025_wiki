# class-history · 班级历史共同记录平台

Cloudflare Workers + D1 + 静态 Assets 的单体应用；界面约定见 [`docs/api-contract.md`](docs/api-contract.md)。

## 1. 本地启动

```bash
npm i
cp .dev.vars.example .dev.vars        # 填 JWT_SECRET 等（Windows: copy）
npm run db:init                       # 建表
npm run dev                           # http://127.0.0.1:8787
curl http://127.0.0.1:8787/api/health # {"ok":true,"db":"ok"}
```

首次需登录 Cloudflare 并创建 D1 库：

```bash
npx wrangler login
npm run db:create     # 输出 database_id，回填到 wrangler.toml
```

## 2. 环境变量

| 变量 | 用途 | 本地 | 生产 |
|---|---|---|---|
| `JWT_SECRET` | JWT HS256 签名密钥（缺失即启动报错） | `.dev.vars` | `npx wrangler secret put JWT_SECRET` |
| `JWT_EXPIRES_IN_SECONDS` | token 有效期，默认 86400 | `.dev.vars` | 同上 |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | 首个 admin 种子账号 | `.dev.vars` | 不设（一次性脚本） |

`.dev.vars` 已在 `.gitignore`，**绝不入库**。

## 3. 目录结构

```
docs/api-contract.md   接口唯一事实来源（含 §8–§13 验收记录）
src/index.js           Hono 入口（/api/health、signup、login、me、news、biographies、events、posts、admin）
src/auth.js            PBKDF2 密码哈希 + HS256 JWT + attachUser/requireAuth/requireAdmin
src/rbac.js            可见性过滤 + 归属校验收（getVisibilityFilter / guardOwnership）
src/news.js            新闻事件：GET（可见性过滤）/ POST（co-creator+）
src/wiki.js            纪传 / 编年：列表、详情、新建、PUT（含详情接口的可见性过滤）
src/posts.js           讨论区：帖子 + 回复 + 每日限额 + admin 部分隐藏
src/admin.js           /api/admin/* 整段 requireAdmin：用户列表 + 角色变更
schema.sql             6 张表一次建对（可重复执行，不清数据）
scripts/seed-admin.mjs 种子 admin（复用 src/auth.js 的 hashPassword）
scripts/verify-w3-news.sh   W3 验收（28 条真表越权）
scripts/verify-w4-wiki.sh   W4 越权验收（35 条）
scripts/verify-xss.mjs      W4 XSS 用例集（42 条）
public/                静态资源（ASSETS 绑定）：首页 / 新闻 / 纪传 / 编年 / 登录 / 注册 / 讨论 / 反馈
public/js/markdown.js  Markdown 渲染管线（marked → DOMPurify），全站唯一 HTML 注入点
public/vendor/         marked / DOMPurify 浏览器构建（升级依赖时需手动同步）
```

## 3.1 快速跑通「登录 → 读回」

```bash
npm i
cp .dev.vars.example .dev.vars     # Windows: copy .dev.vars.example .dev.vars
npm run db:init                    # 建 6 张表（--local）
node scripts/seed-admin.mjs --run --local   # 种子 admin
npm run dev                        # http://127.0.0.1:8787
curl http://127.0.0.1:8787/api/health       # {"ok":true,...,"db":"ok"}
```

完整验收用例与结果见 `docs/api-contract.md` §8（W1）、§9（讨论区）、§10（W2）、§11（W3）、§12（W4 越权）、§13（W4 渲染管线）；

验收脚本可一键重跑（需 dev 已在 8791 端口跑着）：

```bash
bash scripts/verify-w3-news.sh   # W3：news_events 越权（28 条）
bash scripts/verify-w4-wiki.sh   # W4：biographies / events 越权（35 条）
node scripts/verify-xss.mjs      # W4：XSS 用例集（42 条，不需要 dev）
```

## 4. Markdown 渲染约定

Wiki 正文存的是**原始 Markdown**，后端不做 HTML 过滤。净化在前端完成：

```text
原始 Markdown ──marked.parse──▶ 不可信 HTML ──DOMPurify.sanitize──▶ 安全 HTML
```

- 全站唯一注入点是 `public/js/markdown.js` 的 `renderMarkdown()`；不要绕过它直接写 `innerHTML`。
- `public/vendor/` 下的 marked / DOMPurify 是手动复制的浏览器构建，**升级依赖时必须同步复制**并重跑 `node scripts/verify-xss.mjs`。


## 5. 环境备忘

- 域名 `alanredclx.top` 的 NS 已托管在 Cloudflare（`roman.ns.cloudflare.com` / `grannbo.ns.cloudflare.com`），无需迁移，W5 可直接绑自定义域。
