-- ============================================================================
-- migrations/0003_content_hidden_users.sql
-- 新闻 / 纪传 / 编年：按用户定向隐藏（契约 §4.8）
--
-- 背景：此前三类内容只有「角色档位」可见性（public / internal / admin_only，
--       契约 §1.2），无法表达「除了张三，其他人都能看」。讨论区在 W6 已有
--       这个能力（post_hidden_users / reply_hidden_users），本迁移把同一种
--       语义补到正式内容上。
--
-- 为什么不复用讨论区的两张表：那两张表以 post_id / reply_id 单列为主键，
--   而内容表需要 (type, content_id) 两列才能定位（三张表 id 各自自增，
--   同 id 在不同表里是不同东西）。硬合并会让主键与外键都变得可疑。
--
-- 语义：
--   - 有记录 → 对记录中的 user_id 隐藏（列表不返回、详情 404）
--   - 与 visibility 档位**叠加**：任一命中即不可见
--   - admin 永远可见，且能拿到 hidden_for_user_ids
--
-- 可重复执行（IF NOT EXISTS）。
-- ============================================================================

CREATE TABLE IF NOT EXISTS content_hidden_users (
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  hidden_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (type, content_id, user_id)
);

-- 查询热点：列表接口按 (type, user_id) 反查「哪些内容对我隐藏了」
CREATE INDEX IF NOT EXISTS idx_content_hidden_user
  ON content_hidden_users(type, user_id);

-- 反查某条内容的隐藏名单（管理页展示）
CREATE INDEX IF NOT EXISTS idx_content_hidden_target
  ON content_hidden_users(type, content_id);
