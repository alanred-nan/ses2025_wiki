-- ============================================================================
-- migrations/0008_news_sort_position.sql
-- 新闻排序位置：自定义时间词条（time_label）可自由选择插入位置。
--
-- 背景：
--   news_events 的列表排序固定为 time DESC（time 是 ISO 精确时间，NOT NULL）。
--   自定义词条（如「2019年春」「初三上学期期中考」）没有精确时间，time 只能用
--   录入时间兜底，于是只能待在列表顶部 —— 用户没法把「2019年春」放到
--   2020 年新闻的下面。
--
-- 变更：
--   新增可空列 sort_position INTEGER：
--     · NULL      → 按默认规则排序（time DESC, id DESC），不做任何改变
--     · 1         → 放在列表最顶部
--     · k         → 放在列表第 k 位
--   列表排序变成：
--     CASE WHEN sort_position IS NULL THEN 1 ELSE 0 END ASC, sort_position ASC,
--     time DESC, id DESC
--   即「有指定位置的词条新闻按位置排在最前，其余仍按 time 倒序」。
--   同一个位置允许重名（不唯一）：同位置的两条之间按 time DESC 再排。
--
-- 幂等性：
--   SQLite 不支持 ADD COLUMN IF NOT EXISTS，重复执行会报
--   "duplicate column name"，忽略即可。
-- ============================================================================

ALTER TABLE news_events ADD COLUMN sort_position INTEGER
  CHECK (sort_position IS NULL OR sort_position > 0);
