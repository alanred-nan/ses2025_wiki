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
--       INSERT INTO users_new SELECT id, username, password_hash,
--         CASE role WHEN 'co-creater' THEN 'co-creator' ELSE role END,
--         created_at FROM users;
--       DROP TABLE users; ALTER TABLE users_new RENAME TO users;
--       CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
--     COMMIT;
--
-- ⚠️ 登录方式变更说明（email → username，迁移 0006）：
--   users.email 已改为 users.username（3~32 字符，字母/数字/下划线/连字符/点，
--   大小写不敏感唯一）。存量库用 migrations/0006_users_username.sql 重建表，
--   旧用户名由邮箱 @ 前缀推导；详见该迁移文件的注释。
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
  username      TEXT NOT NULL COLLATE NOCASE     -- 登录名：3~32 字符，字母/数字/下划线/连字符/点
                CHECK (length(username) BETWEEN 3 AND 32),
  password_hash TEXT NOT NULL,                 -- 格式 pbkdf2$<iter>$<salt_b64>$<hash_b64>
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin','co-creator','read-only')),
  -- token_version（W8）：role 变更时 +1，旧 token 里的 tv 对不上就作废。
  -- 解决 auth.js 的已知局限「降权后旧 token 仍带旧角色」。
  token_version INTEGER NOT NULL DEFAULT 0,
  -- nickname（契约 §3.3.1）：对外展示名。可空 —— 空则回退为用户名。
  -- **不要求唯一**：班级场景重名很正常，强行唯一会把用户拦在注册之外。
  nickname      TEXT CHECK (nickname IS NULL OR length(nickname) BETWEEN 1 AND 20),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- ---------------------------------------------------------------------------
-- news_events —— 新闻事件（结构化，一行一记录；首页滚动来源）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS news_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,                 -- 排序键：exact=新闻发生时间 ISO 8601；day=当天 00:00:00 UTC；range=区间头一天 00:00:00 UTC
  time_mode     TEXT NOT NULL DEFAULT 'exact'  -- 时间形态（迁移 0010）：exact 精确时间 / day 精确到天 / range 时间区间
                CHECK (time_mode IN ('exact','day','range')),
  range_end     TEXT,                          -- 仅 range 模式：区间结束日 'YYYY-MM-DD'；其余模式 NULL
  time_label    TEXT,                          -- 显示用时间词条（如「2019年春」），选填、可空；非空时优先显示
                CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50),
  sort_position INTEGER,                       -- 插入位置（迁移 0008/0009）：NULL=按 time DESC；0=置顶；k=插到第 k 条未定位新闻之后
                CHECK (sort_position IS NULL OR sort_position >= 0),
  location      TEXT,                          -- 可空
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public','internal','admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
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

-- ---------------------------------------------------------------------------
-- feedbacks —— 共创者 → 管理员反馈（契约 §4.6，W7 建）
--   提交：co-creator / admin；读取与标记：仅 admin。
--   is_resolved: 0 = open，1 = done；不做删除，只做状态流转。
--   resolved_at: 首次转为 done 的时间，回退为 open 时清空。
-- ---------------------------------------------------------------------------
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
CREATE INDEX IF NOT EXISTS idx_feedbacks_resolved ON feedbacks(is_resolved, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_feedbacks_created  ON feedbacks(created_at DESC, id DESC);

-- ============================================================================
-- post_hidden_users / reply_hidden_users —— 讨论区**按用户**定向隐藏（契约 §4.5.8）
--   由迁移 0001 引入。**这里补上是因为**：先前它们只存在于 migrations/，
--   导致全新库用 db:init 跑 schema.sql 时不会建这两张表，
--   而老库又因为已经被 0001 建好了而看不出问题。
--   （同类事故：feedbacks 曾只写在 schema.sql、没有迁移，导致线上缺表。）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS post_hidden_users (
  post_id    INTEGER NOT NULL REFERENCES posts(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS reply_hidden_users (
  reply_id   INTEGER NOT NULL REFERENCES post_replies(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reply_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_post_hidden_user  ON post_hidden_users(user_id);
CREATE INDEX IF NOT EXISTS idx_reply_hidden_user ON reply_hidden_users(user_id);

-- ============================================================================
-- content_hidden_users —— 新闻/纪传/编年的**按用户**定向隐藏（契约 §4.8）
--   与 visibility 档位是两个维度，**叠加生效**（任一命中即不可见）。
--   为什么不用单一 content_id：三张表的 id 各自自增，同 id 在不同表里
--   是不同东西，必须带上 type 才能唯一定位。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_hidden_users (
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  hidden_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (type, content_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_content_hidden_user
  ON content_hidden_users(type, user_id);
CREATE INDEX IF NOT EXISTS idx_content_hidden_target
  ON content_hidden_users(type, content_id);

-- ============================================================================
-- revisions —— 保存快照（W8）
--   **只存不展示**：没有读接口，需要时用 SQL 直查（省掉一整套 UI）。
--   写入时机：每次 PUT 成功前，把**旧内容**存为一条快照。
--     删前存、删后存都行，但要选一种理由充分的：
--     存旧内容能回答「这篇被改成了什么样」；存新内容则最新版永远与主表重复。
--   不存可见性：可见性不是内容，历史可读范围应由当前值决定，
--     否则回看旧快照就能绕过后来的收窄。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS revisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  title       TEXT,                              -- news 无标题，为 NULL
  content     TEXT NOT NULL,
  author_id   INTEGER NOT NULL REFERENCES users(id),  -- 是**执行编辑的人**，非原作者
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 查某篇的全部历史：WHERE type = ? AND content_id = ? ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_revisions_target ON revisions(type, content_id, created_at DESC, id DESC);

-- ============================================================================
-- 以下表 W1 不建（detailed-W1.md §4.3.5），占位备忘，等到对应周再放开。
-- ----------------------------------------------------------------------------
-- revisions（W8）：已于上方放开（不再是占位）。
-- feedbacks（W7）：已于 §4.6 实现，建表语句已在上方放开（不再是占位）。
-- ============================================================================

-- 注：updated_at 在 UPDATE 语句里手工写 updated_at = datetime('now')，
--     W1 不上触发器（detailed-W1.md §4.3.4）。
