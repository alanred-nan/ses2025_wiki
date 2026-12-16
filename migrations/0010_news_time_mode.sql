-- ============================================================================
-- 0010_news_time_mode.sql —— 新闻时间形态升级：精确时间 / 精确到天 / 时间区间
--
-- 背景（用户需求）：
--   1. 加入「模糊时间」：除了精确到分钟，还支持「精确到天」（只有日期）与「时间区间」
--      （起止两天）；区间以「区间头一天」作为排序时间。
--   2. 时间词条改为**每种时间记录方式的选填项**：精确时间/精确到天/区间都可以再填
--      一个显示用词条（如「2019年春」）；词条在精确/单天/区间模式下不再是必填，
--      也不再是唯一的时间承载方式。
--   3. 同时保留 sort_position（迁移 0008/0009）—— 现在所有新闻（不再区分是否有
--      时间词条）都可以指定插入位置；规则仍是 0=置顶、k=插到第 k 条未定位新闻之后。
--
-- 新增列：
--   time_mode TEXT NOT NULL DEFAULT 'exact' CHECK (time_mode IN ('exact','day','range'))
--     exact = 精确时间（datetime-local，time 用原值）
--     day   = 精确到天（date，服务端把 time 归一为当天 00:00:00 UTC，排序正确）
--     range = 时间区间（date 起 + date 止，time = 区间头一天的 00:00 作为排序键，range_end 存结束日）
--   range_end TEXT  -- 仅 range 模式：区间结束日 'YYYY-MM-DD'；其余模式 NULL
--
-- 说明：time 列仍是排序键（NOT NULL），列表排序始终 `time DESC, id DESC`，无需建立
--       新索引。旧数据 time_label 非空、time 为录入时间 → time_mode='exact'（显示词条、
--       排序按录入时间），行为与迁移 0009 完全一致。
-- ============================================================================

PRAGMA defer_foreign_keys = ON;

CREATE TABLE news_events_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,                   -- 排序键：exact=精确时间；day=当天 00:00:00 UTC；range=区间头一天 00:00:00 UTC
  time_mode     TEXT NOT NULL DEFAULT 'exact'
                CHECK (time_mode IN ('exact','day','range')),
  range_end     TEXT,                             -- 仅 range 模式：区间结束日 'YYYY-MM-DD'
  time_label    TEXT CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50), -- 显示用时间词条（选填），可空；非空时优先显示
  sort_position INTEGER CHECK (sort_position IS NULL OR sort_position >= 0),  -- 插入位置：NULL=按 time DESC；0=置顶；k=插到第 k 条未定位新闻之后
  location      TEXT,                             -- 可空
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public','internal','admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO news_events_new (id, time, time_mode, range_end, time_label, sort_position,
                             location, content, author_id, visibility, created_at)
SELECT id, time, 'exact', NULL, time_label, sort_position,
       location, content, author_id, visibility, created_at
  FROM news_events;

DROP TABLE news_events;
ALTER TABLE news_events_new RENAME TO news_events;

CREATE INDEX IF NOT EXISTS idx_news_created    ON news_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_visibility ON news_events(visibility);

PRAGMA defer_foreign_keys = OFF;
