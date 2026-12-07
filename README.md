# class-history · 班级历史共同记录平台

Cloudflare Workers + D1 + 静态 Assets 的单体应用；界面约定见 [`docs/api-contract.md`](docs/api-contract.md)。

## 1. 本地启动

```bash
npm i
cp .dev.vars.example .dev.vars        # 填 JWT_SECRET 等（Windows: copy）
npm run db:init                       # 建表（W1 T4 完成后可用）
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
docs/api-contract.md   接口唯一事实来源（含三种角色权限矩阵 §2.2）
src/index.js           Hono 入口（W1 只有 /api/health）
src/permissions.js     三种角色权限声明的唯一可执行来源（W2 中间件照此实现）
schema.sql             W1 T4：4 张表一次建对
scripts/seed-admin.mjs W1 T6：种子 admin
```

> 权限改动只改 `src/permissions.js` + 契约 §2.2 两处，不得在 handler 里手写 `role === 'admin'` 判断。

## 4. 协作规范

- `main` 受保护，禁止直接 push，需 PR + 1 人 review。
- 分支名 `feat/<模块>`：`feat/w1-contract`、`feat/w1-api`、`feat/w1-frontend-shell`。
- **契约先行**：改接口先改 `docs/api-contract.md` 并在群里 @ 对方，契约未更新不算完成。
- 角色拼写统一 **`co-creator`**（契约 §1.1）；卡住 45min 即换手/求助。

## 5. 环境备忘

- 域名 `alanredclx.top` 的 NS 已托管在 Cloudflare（`roman.ns.cloudflare.com` / `grannbo.ns.cloudflare.com`），无需迁移，W5 可直接绑自定义域。
