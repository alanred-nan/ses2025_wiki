-- ============================================================================
-- migrations/0002_token_version_and_revisions.sql
-- W8：失效旧 token（token_version）+ 保存快照（revisions）
--
-- 背景：
--   1. auth.js 的已知局限——「JWT 里的 role 是签发时快照，降权后旧 token
--      仍带旧角色」。此前靠「所有鉴权都回查 D1」缓解，但**可见性判断以外的
--      路径**（例如前端拿到 role 后做的 UI 隐藏）仍会短暂不一致。本迁移给
--      users 加 token_version：role 变更时 +1，旧 token 里带的 tv 对不上
--      立即作废，窗口从「24 小时」缩到「下一次请求」。
--   2. 「后写覆盖丢内容」——两人同时编辑同一篇，后保存的覆盖前者且无迹可寻。
--      本迁移建 revisions 表，每次 PUT 成功后存一条**旧内容**快照。
--
-- 可重复执行：
--   SQLite 不支持 ADD COLUMN IF NOT EXISTS，故 0002 拆成两步：
--   - 建表部分（IF NOT EXISTS）可重复执行；
--   - 加列部分由 wrangler 的 migrations 追踪保证只跑一次。
--   若手工在旧库上执行，加列语句报 "duplicate column" 属正常，忽略即可。
-- ============================================================================

-- ---- users.token_version ------------------------------------------------
-- 已存在的用户从 0 开始；此后每次 role 变更 +1。
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;

-- ---- revisions --------------------------------------------------------
-- 只存不展示：没有读接口，需要时用 SQL 直查。
--
-- 存的是**旧内容**（更新前的样子），理由：
--   - 主表本身就是最新版，再存一份新内容纯属冗余；
--   - 回看历史时真正想知道的是「改成什么样之前是什么样」。
-- 不存可见性：历史快照的可读范围应由**当前**可见性决定，
--   否则把文章收窄为 admin_only 后，旧快照反而能被读到。
CREATE TABLE IF NOT EXISTS revisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  title       TEXT,                                   -- news 无标题，为 NULL
  content     TEXT NOT NULL,
  author_id   INTEGER NOT NULL REFERENCES users(id),  -- **执行编辑的人**，非原作者
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_revisions_target
  ON revisions(type, content_id, created_at DESC, id DESC);
