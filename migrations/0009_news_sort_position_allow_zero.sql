-- ============================================================================
-- migrations/0009_news_sort_position_allow_zero.sql
-- 词条新闻插入位置：允许 sort_position = 0（置顶）。
--
-- 背景：
--   迁移 0008 的 CHECK 是 sort_position > 0，1 表示最顶。但前端下拉是
--   「在第 k 条（…）之后」——k=1 表示插到第 1 条未定位新闻之后（第二条之前），
--   不是最顶；而且当时服务端把所有带位置的行一律排在最前，导致「在第 4 条之后」
--   实际仍停在顶端，看起来像「选了位置没生效」。
--
--   改为：sort_position = 0 → 置顶；sort_position = k → 插到第 k 条未定位新闻之后。
--   列表排序按「未定位新闻的 time DESC 顺序里、第 k 条之后插入」来落位。
--   这需要把 CHECK 从 > 0 放宽到 >= 0。
--
-- 变更：
--   SQLite 不能直接 ALTER CHECK，需要重建表搬数据再换名（与 0006 同一套手法）。
--   注意：news_events 没有外键引用它，重建风险小；仍先 pragma defer_foreign_keys。
--
-- 幂等性：
--   重复执行会因新表 CHECK 已是 >= 0 而「看似无变化」，但 DROP/CREATE 会重跑；
--   wrangler 记录已执行的迁移，正常不会重跑。
-- ============================================================================

PRAGMA defer_foreign_keys = on;

CREATE TABLE news_events_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,
  time_label    TEXT CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50),
  sort_position INTEGER CHECK (sort_position IS NULL OR sort_position >= 0),
  location      TEXT,
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public','internal','admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO news_events_new (id, time, time_label, sort_position, location, content, author_id, visibility, created_at)
SELECT id, time, time_label, sort_position, location, content, author_id, visibility, created_at
  FROM news_events;

DROP TABLE news_events;
ALTER TABLE news_events_new RENAME TO news_events;

CREATE INDEX IF NOT EXISTS idx_news_created    ON news_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility);

PRAGMA defer_foreign_keys = off;
