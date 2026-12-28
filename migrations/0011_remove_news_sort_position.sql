-- ============================================================================
-- 0011_remove_news_sort_position.sql
--
-- 目标结构（与 schema.sql 一致）：删除新闻手工排序位置规则（sort_position），
-- 新闻统一按 time DESC, id DESC 排序；time_mode / range_end 保留。
--
-- ⚠️ 为什么这份迁移要「两段式」（先 stage 再重建）：
--   线上库的 news_events 表并不是迁移 0010 产出的结构（表被迁移流程之外的
--   手工 SQL / 导入改写过），实际长这样：
--       id, time('YYYY-MM-DD' 日期串), range_end(NOT NULL), time_label,
--       sort_position, location, content, author_id, visibility, created_at
--   —— **没有 time_mode 列**，且 time 是日期串而非 ISO 时间戳。
--   直接 SELECT time_mode 会报 `no such column: time_mode`。
--
--   因此本迁移只引用「两种源结构都存在的列」，把数据先灌进 stage 表，
--   再按规则派生 time_mode / range_end / time，最后重建目标表。
--   这样同一份脚本既能处理线上遗留结构，也能处理已是 0010 结构的库。
--
-- 派生规则：
--   · range_end 非空且 ≠ time  → 'range'（区间，range_end 保留 'YYYY-MM-DD'）
--   · range_end 非空且 = time  → 'day'（区间首末日相同 → 单天，range_end 置 NULL）
--   · range_end 为空且 time 形如 '...T00:00:00.000Z' → 'day'
--   · 其余（range_end 为空、time 为带时分的 ISO） → 'exact'
--   · time 是 10 位日期串 → 补成 'YYYY-MM-DDT00:00:00.000Z'（UTC 零点）
--
-- 数据：sort_position 直接丢弃（功能已下线）；其余字段原样保留，id 不变。
-- 幂等性：重复执行会再重建一次表（stage 表先 DROP），结果一致。
-- ============================================================================

PRAGMA defer_foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- ① 归一化：只取两种源结构共有的列（不引用 time_mode / sort_position）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS news_events_stage;

CREATE TABLE news_events_stage (
  id         INTEGER PRIMARY KEY,
  time       TEXT NOT NULL,
  range_end  TEXT,
  time_label TEXT,
  location   TEXT,
  content    TEXT NOT NULL,
  author_id  INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public',
  created_at TEXT NOT NULL
);

INSERT INTO news_events_stage (
  id, time, range_end, time_label,
  location, content, author_id, visibility, created_at
)
SELECT
  id, time, range_end, time_label,
  location, content, author_id, visibility, created_at
FROM news_events;

-- ---------------------------------------------------------------------------
-- ② 重建目标表
-- ---------------------------------------------------------------------------
CREATE TABLE news_events_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,
  time_mode     TEXT NOT NULL DEFAULT 'exact'
                CHECK (time_mode IN ('exact', 'day', 'range')),
  range_end     TEXT,
  time_label    TEXT CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50),
  location      TEXT,
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO news_events_new (
  id, time, time_mode, range_end, time_label,
  location, content, author_id, visibility, created_at
)
SELECT
  id,
  CASE WHEN length(time) = 10 THEN time || 'T00:00:00.000Z' ELSE time END,
  CASE
    WHEN range_end IS NOT NULL AND range_end <> time THEN 'range'
    WHEN range_end IS NOT NULL AND range_end =  time THEN 'day'
    WHEN time LIKE '%T00:00:00.000Z'                  THEN 'day'
    ELSE 'exact'
  END,
  CASE
    WHEN range_end IS NULL    THEN NULL
    WHEN range_end = time     THEN NULL
    ELSE range_end
  END,
  time_label,
  location,
  content,
  author_id,
  visibility,
  created_at
FROM news_events_stage;

DROP TABLE news_events;
ALTER TABLE news_events_new RENAME TO news_events;
DROP TABLE news_events_stage;

CREATE INDEX IF NOT EXISTS idx_news_created    ON news_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility);

PRAGMA defer_foreign_keys = OFF;
