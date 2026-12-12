-- ============================================================================
-- migrations/0005_feedbacks.sql
-- 补建 feedbacks 表（契约 §4.6）
--
-- 为什么需要这个迁移（真实事故）：
--   feedbacks 表最初只写在 schema.sql 里（W7），而 schema.sql 只在
--   **全新库**上用 `db:init` 跑一次。线上库是 W5 部署时建的，那时
--   feedbacks 还不存在；W7 之后既没重跑 schema.sql、也没有对应迁移，
--   于是线上永久缺这张表 —— 表现为「管理员看全部反馈 500」。
--
--   本地一直正常，是因为本地库被 db:init 反复重建过。
--   这类「本地有、线上没有」的差异，只有真跑一遍线上才能发现。
--
-- 规则（已写入 docs/operations.md）：
--   **任何新增表都必须同时提供迁移文件**，不能只改 schema.sql。
--   schema.sql 是「新库一次建对」，migrations 是「已有库如何追上来」。
--
-- 可重复执行（IF NOT EXISTS）。
-- ============================================================================

CREATE TABLE IF NOT EXISTS feedbacks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  content     TEXT NOT NULL
              CHECK (length(content) > 0 AND length(content) <= 1000),
  is_resolved INTEGER NOT NULL DEFAULT 0 CHECK (is_resolved IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

-- 支撑列表两个查询：
--   1) 不筛状态：ORDER BY created_at DESC, id DESC
--   2) 筛 open/done：WHERE is_resolved = ? + 同上排序
CREATE INDEX IF NOT EXISTS idx_feedbacks_resolved
  ON feedbacks(is_resolved, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_feedbacks_created
  ON feedbacks(created_at DESC, id DESC);
