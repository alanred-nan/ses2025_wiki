-- ============================================================================
-- migrations/0001_post_hidden_users.sql
-- W6：讨论区「按用户隐藏」（语义 A —— 定向静音）
--
-- 背景：原 schema 的 posts.is_hidden / post_replies.is_hidden 是**全局布尔**，
--       置 1 即对除 admin 外所有人不可见。本迁移新增两张关联表，支持
--       「admin 让**指定用户**看不到某条内容，其他人不受影响」。
--
-- 语义（契约 §4.5.8）：
--   - is_hidden = 1            → 全局隐藏（原有行为，保留不变）
--   - post_hidden_users 有记录 → 仅对记录中的 user_id 隐藏
--   - 两者取「或」：任一命中即不可见
--   - admin 永远可见，且能区分两种隐藏来源
--
-- 可重复执行（IF NOT EXISTS）。
-- ============================================================================

-- 帖子级别的定向隐藏
CREATE TABLE IF NOT EXISTS post_hidden_users (
  post_id    INTEGER NOT NULL REFERENCES posts(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);

-- 回复级别的定向隐藏
CREATE TABLE IF NOT EXISTS reply_hidden_users (
  reply_id   INTEGER NOT NULL REFERENCES post_replies(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reply_id, user_id)
);

-- 查询热点：列表接口要按 user_id 反查「哪些帖子对我隐藏了」
CREATE INDEX IF NOT EXISTS idx_post_hidden_user  ON post_hidden_users(user_id);
CREATE INDEX IF NOT EXISTS idx_reply_hidden_user ON reply_hidden_users(user_id);
