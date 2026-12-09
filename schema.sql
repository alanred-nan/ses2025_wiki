-- ============================================================================
-- class-history · D1 schema（W1 T4）
-- ----------------------------------------------------------------------------
-- 依据：concept/detailed-W1.md §4、docs/api-contract.md §1.1 / §1.2 / §7
--
-- 设计原则：
--   1. 一次建对，不留 ALTER —— W1 是空库，author_id / visibility 直接写在
--      建表语句里（避免 Structure.md §5.2 那种给存量数据补列的迁移路径）。
--   2. 全部 IF NOT EXISTS —— 可重复执行，且**重复执行不会清数据**。
--   3. 角色拼写统一 co-creator（带连字符，契约 §1.1）。此拼写与 CHECK
--      约束务必保持一致，否则 W2 的权限体系会整体失效。
--
-- ⚠️ 拼写变更说明（co-creater → co-creator）：
--   早期版本的角色枚举写作 'co-creater'（无连字符），现已全仓统一为
--   'co-creator'。本文件供**空库**初始化用，无兼容负担；但若某个库是
--   旧版本建的，其 users 行可能是 'co-creater'，会被下面的 CHECK 拒绝。
--   SQLite 无法 ALTER 掉 CHECK，需重建表并迁移数据：
--     BEGIN;
--       CREATE TABLE users_new (... 与本文件定义相同 ...);
--       INSERT INTO users_new SELECT id, email, password_hash,
--         CASE role WHEN 'co-creater' THEN 'co-creator' ELSE role END,
--         created_at FROM users;
--       DROP TABLE users; ALTER TABLE users_new RENAME TO users;
--       CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
--     COMMIT;
--   截至提交时远程 D1 尚未创建，无存量数据需迁移。
--
-- 执行：
--   本地  npm run db:init          # wrangler d1 execute --local
--   远端  npm run db:init:remote   # W5 才用，W1 不碰生产
-- ============================================================================

-- ---------------------------------------------------------------------------
-- users —— 账号与角色（W1 建）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT UNIQUE NOT NULL,          -- 服务端统一 trim() + 转小写后写入（契约 §3.1）
  password_hash TEXT NOT NULL,                 -- 格式 pbkdf2$<iter>$<salt_b64>$<hash_b64>
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin','co-creator','read-only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- ---------------------------------------------------------------------------
-- news_events —— 新闻事件（结构化，一行一记录；首页滚动来源）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS news_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  time       TEXT NOT NULL,                    -- 新闻发生时间，ISO 8601
  location   TEXT,                             -- 可空
  content    TEXT NOT NULL,
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_news_created    ON news_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility);

-- ---------------------------------------------------------------------------
-- biographies —— 人物传记（整篇 Markdown，PUT 全覆盖）
-- ---------------------------------------------------------------------------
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
CREATE INDEX IF NOT EXISTS idx_bio_created    ON biographies(created_at DESC);

-- ---------------------------------------------------------------------------
-- event_records —— 事件记录（整篇 Markdown，PUT 全覆盖）
-- ---------------------------------------------------------------------------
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
CREATE INDEX IF NOT EXISTS idx_event_created    ON event_records(created_at DESC);

-- ---------------------------------------------------------------------------
-- posts —— 讨论区帖子（契约 §4.5）
--   每人每日限 3 条（UTC+8 换日）；所有登录用户可发；所有人可看。
--   is_hidden = 1 表示被 admin 部分隐藏，仅 admin 可见。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  content    TEXT NOT NULL
             CHECK (length(content) > 0 AND length(content) <= 2000),
  is_hidden  INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 支撑两个查询：
--   1) 每日限额：WHERE user_id = ? AND date(created_at,'+8 hours') = date('now','+8 hours')
--   2) 列表排序：ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_posts_user_day ON posts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_posts_created  ON posts(created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- post_replies —— 讨论区回复（契约 §4.5）
--   回复不计入每日发帖限额；主帖被隐藏时其回复一并不可见。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS post_replies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  content    TEXT NOT NULL
             CHECK (length(content) > 0 AND length(content) <= 500),
  is_hidden  INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_replies_post    ON post_replies(post_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_replies_created ON post_replies(created_at DESC);

-- ============================================================================
-- 以下表 W1 不建（detailed-W1.md §4.3.5），占位备忘，等到对应周再放开。
-- ----------------------------------------------------------------------------
-- revisions（W8）：每次保存插一条快照，只存不展示
--   CREATE TABLE IF NOT EXISTS revisions (
--     id          INTEGER PRIMARY KEY AUTOINCREMENT,
--     type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
--     content_id  INTEGER NOT NULL,
--     title       TEXT,
--     content     TEXT NOT NULL,
--     author_id   INTEGER NOT NULL REFERENCES users(id),
--     created_at  TEXT NOT NULL DEFAULT (datetime('now'))
--   );
--
-- feedbacks（W7）：共创者 → 管理员反馈
--   CREATE TABLE IF NOT EXISTS feedbacks (
--     id          INTEGER PRIMARY KEY AUTOINCREMENT,
--     user_id     INTEGER NOT NULL REFERENCES users(id),
--     content     TEXT NOT NULL,
--     is_resolved INTEGER NOT NULL DEFAULT 0,
--     created_at  TEXT NOT NULL DEFAULT (datetime('now'))
--   );
-- ============================================================================

-- 注：updated_at 在 UPDATE 语句里手工写 updated_at = datetime('now')，
--     W1 不上触发器（detailed-W1.md §4.3.4）。
