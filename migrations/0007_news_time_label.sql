-- ============================================================================
-- migrations/0007_news_time_label.sql
-- 新闻时间支持「自定义词条」。
--
-- 背景：
--   news_events.time 是 ISO 8601 精确时间（NOT NULL），既是显示值也是排序键。
--   但班级史里有些事件没有精确到秒的时间，只有「2019年春」「初三上学期期中考」
--   这类说法。硬填一个具体日期反而是编造。
--
-- 变更：
--   新增可空列 time_label —— 用户自定义的时间词条（≤50 字符）。
--   · 前端：新建/编辑新闻时，时间控件二选一：
--       [精确时间]  用原来的 datetime 输入，time_label 传 null；
--       [自定义词条] 填一句文字（如「2019年春」），time_label 存这句话，
--                   time 存录入时间（服务端兜底为当前时间）。
--   · 列表 / 详情：time_label 非空时优先显示词条，否则显示格式化后的 time。
--   · 排序：仍按 time 倒序 —— 自定义词条的条目没有精确时间，
--           排序键取录入时间（这一点在接口契约里写明）。
--
-- 不改动的部分：
--   time 仍然 NOT NULL，作为排序键与兜底显示值，避免给历史数据引入空值。
--
-- 幂等性：
--   SQLite 不支持 ADD COLUMN IF NOT EXISTS，手工重复执行会报
--   "duplicate column name" 错误，忽略即可。
-- ============================================================================

ALTER TABLE news_events ADD COLUMN time_label TEXT
  CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50);
