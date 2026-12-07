-- =============================================================================
-- class-history · schema.sql  (W1 · T4)
-- 目标：4 张表一次建对，不留 ALTER。含 author_id / visibility。
-- 角色标识统一 co-creator（见 docs/api-contract.md §1.1）
-- 可见性枚举 public | internal | admin_only（同契约 §1.2）
-- 所有语句幂等（IF NOT EXISTS），重复执行不会清数据。
--
-- 本地执行： npx wrangler d1 execute class-history --local  --file=./schema.sql
-- 生产执行： npx wrangler d1 execute class-history --remote --file=./schema.sql   (W5)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- W7/W8 预留（W1 不建，故意留空占位）：
--   revisions(id, content_type, content_id, editor_id, snapshot, created_at)
--   feedbacks(id, author_id, content, status, created_at, updated_at)
--   users.token_version  (W8 收口：降权/踢出旧 JWT)
-- 见 concept/detailed-W1.md §4.3.5
-- -----------------------------------------------------------------------------

-- --------------------------------- users -------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,                    -- 服务端 trim + 小写后存储
  password_hash TEXT NOT NULL,                           -- pbkdf2$<iter>$<salt_b64>$<hash_b64>
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin', 'co-creator', 'read-only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))  -- ISO 8601 UTC，无 Z 后缀
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- ------------------------------ news_events -----------------------------------
-- 结构化一行一记录，首页滚动来源（W3）
CREATE TABLE IF NOT EXISTS news_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  time       TEXT NOT NULL,                              -- 新闻发生时间，ISO 8601
  location   TEXT,                                       -- 可空
  content    TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 5000),
  author_id  INTEGER NOT NULL REFERENCES users(id),      -- W2 归属校验依据
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_news_created ON news_events(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_author ON news_events(author_id);

-- ------------------------------ biographies -----------------------------------
-- 整篇 Markdown 文档（W4）
CREATE TABLE IF NOT EXISTS biographies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))     -- 由 UPDATE 语句显式 set，不用触发器
);

CREATE INDEX IF NOT EXISTS idx_bio_visibility ON biographies(visibility, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_bio_author ON biographies(author_id);

-- ----------------------------- event_records ----------------------------------
-- 整篇 Markdown 文档（W4）
CREATE TABLE IF NOT EXISTS event_records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_event_visibility ON event_records(visibility, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_author ON event_records(author_id);

-- =============================================================================
-- 自检（可选，手工跑）：
--   npx wrangler d1 execute class-history --local --command="SELECT name FROM sqlite_master WHERE type='table'"
--   npx wrangler d1 execute class-history --local --command="PRAGMA table_info(news_events)"
-- =============================================================================
