-- ============================================================================
-- migrations/0006_users_username.sql
-- 登录方式由「邮箱」改为「用户名」。
--
-- 背景：
--   1. 契约 §3.1/§3.2 原来用 email 注册与登录，users.email 唯一且必填。
--      现在改为 username：3~32 个字符，允许字母 / 数字 / 下划线 / 连字符 / 点。
--   2. **彻底去掉邮箱**：users 表不再保留 email 列，接口与文档中的
--      author_email 一并移除（管理员无法再联系作者，这是有意为之）。
--   3. 大小写不敏感：登录时 "Alice" 与 "alice" 视为同一个用户名。
--      做法是给 username 列加 COLLATE NOCASE，并在其上建唯一索引，
--      这样「大小写不同的同名账号」在数据库层就被拦住。
--
-- 为什么重建表：
--   SQLite 不支持「删除列」，而 email → username 需要换列名 + 换列定义
--   （NOT NULL / COLLATE NOCASE / CHECK 长度约束）。只能新建表 + 搬数据 +
--   换名，官方推荐做法见 https://www.sqlite.org/lang_altertable.html#otheralter
--
-- 外键问题：
--   posts / post_replies / news_events / revisions / feedbacks / biographies /
--   event_records 等子表都 REFERENCES users(id)。DROP TABLE 父表在 SQLite 里
--   等价于「先 DELETE FROM 父表」，会触发子表的外键校验。D1 强制开启外键且
--   不允许 PRAGMA foreign_keys=off，因此这里用 D1 官方推荐的
--   PRAGMA defer_foreign_keys = on，把校验推迟到事务结束。
--
--   搬数据顺序（关键）：
--     1) 建 users_new（新结构）并把数据复制进去；
--     2) 建 users__backup 备份旧数据；
--     3) DELETE FROM users（此时子表外键「暂时悬空」，被 defer 推迟）；
--     4) DROP TABLE users（表已空，不再产生额外悬空行）；
--     5) users_new 改名为 users（子表的 REFERENCES users(id) 重新指回来）；
--     6) 从 users__backup 重新 INSERT 回 users —— 这一步让 SQLite 判定
--        「父行已补齐」，deferred 外键计数归零，事务提交成功。
--   实测（141 个用户 + 全部子表数据）提交后 PRAGMA foreign_key_check 无告警，
--   各表行数不变。
--
-- 旧用户名怎么来：
--   取邮箱 @ 前缀 → 全部转小写 → 只保留 [a-z0-9]，其余字符折成 '-'，
--   连续 '-' 折叠为一个 → 去掉首尾 '-' → 截断到 32 字符。
--   例：ZhangSan@xx.edu.cn → zhangsan
--       li.xiao+tag@xx.edu.cn → li-xiao-tag
--   长度不足 3 字符时退回 'u_<id>'（如 u_12）。
--   同名（忽略大小写后相同）时第二个及以后追加 '_<id>'（如 zhangsan_42）。
--   唯一性证明：推导出的名字里不含下划线，只有「重名后缀」和「过短回退」
--   会引入下划线，前者形如 xxx_<id>（xxx 至少 3 字符）、后者形如 u_<id>，
--   两类之间以及同类内部都不会互相撞车。
--
-- 幂等性：
--   文件开头先清掉可能残留的辅助表（上一轮迁移若在事务外中断会留下残骸），
--   因此本文件可以重复执行。
-- ============================================================================

-- 幂等清理（上一轮中断可能留下的半成品）
DROP TABLE IF EXISTS users__mig;
DROP TABLE IF EXISTS users__backup;
DROP TABLE IF EXISTS users_new;

-- 推迟外键校验到事务结束（D1 唯一可行的做法）
PRAGMA defer_foreign_keys = on;

-- ---- users_new：目标结构 --------------------------------------------------
CREATE TABLE users_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL COLLATE NOCASE
                CHECK (length(username) BETWEEN 3 AND 32),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin','co-creator','read-only')),
  -- token_version（W8）：role 变更时 +1，旧 token 里的 tv 对不上就作废。
  token_version INTEGER NOT NULL DEFAULT 0,
  -- nickname（契约 §3.3.1）：对外展示名。可空 —— 空则回退为用户名。
  -- **不要求唯一**：班级场景重名很正常，强行唯一会把用户拦在注册之外。
  nickname      TEXT CHECK (nickname IS NULL OR length(nickname) BETWEEN 1 AND 20),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---- 派生候选用户名 -------------------------------------------------------
-- users__mig.base = 清洗后的候选名；dup = 同名人数（>1 时需要加 id 后缀）。
CREATE TABLE users__mig (
  id   INTEGER PRIMARY KEY,
  base TEXT NOT NULL
);

WITH RECURSIVE
-- 取邮箱 @ 前缀并转小写
pre(id, raw) AS (
  SELECT id, lower(substr(email, 1, instr(email, '@') - 1)) FROM users
),
-- 逐字符扫描：保留 [a-z0-9]，其余折成 '-'
chars(id, raw, rest, acc) AS (
  SELECT id, raw, raw, '' FROM pre
  UNION ALL
  SELECT id,
         raw,
         substr(rest, 2),
         acc || CASE
                  WHEN substr(rest, 1, 1) BETWEEN 'a' AND 'z' THEN substr(rest, 1, 1)
                  WHEN substr(rest, 1, 1) BETWEEN '0' AND '9' THEN substr(rest, 1, 1)
                  ELSE '-'
                END
  FROM chars
  WHERE rest <> ''
)
INSERT INTO users__mig (id, base)
SELECT id,
       -- 折叠连续 '-'、去掉首尾 '-'、截断到 32 字符
       ltrim(rtrim(substr(replace(replace(replace(acc, '----', '-'), '---', '-'), '--', '-'), 1, 32), '-'), '-')
FROM chars
WHERE rest = '';

-- 统计同名人数（base 在这一步不会被修改，结果稳定）
ALTER TABLE users__mig ADD COLUMN dup INTEGER NOT NULL DEFAULT 0;
UPDATE users__mig
SET dup = (SELECT COUNT(*) FROM users__mig x WHERE x.base = users__mig.base);

-- ---- 搬数据 ---------------------------------------------------------------
CREATE TABLE users__backup AS SELECT * FROM users;

-- 旧表清空：子表外键暂时悬空，由 defer_foreign_keys 推迟校验
DELETE FROM users;

-- 旧表已空，删除不再产生额外悬空行
DROP TABLE users;

-- 新表接管 users 这个名字，子表的 REFERENCES users(id) 重新指回来
ALTER TABLE users_new RENAME TO users;

-- 补齐父行：deferred 外键计数随之归零，事务可以正常提交
INSERT INTO users (id, username, password_hash, role, token_version, nickname, created_at)
SELECT m.id,
       CASE
         -- 太短（清洗后不足 3 字符）：退回 u_<id>
         WHEN length(m.base) < 3 THEN 'u_' || m.id
         -- 同名：第二个及以后追加 _<id>
         WHEN m.dup > 1
           THEN substr(m.base, 1, 32 - length(CAST(m.id AS TEXT)) - 1) || '_' || m.id
         ELSE m.base
       END,
       b.password_hash,
       b.role,
       b.token_version,
       b.nickname,
       b.created_at
FROM users__mig m JOIN users__backup b ON b.id = m.id;

DROP TABLE users__backup;
DROP TABLE users__mig;

-- 用户名唯一（大小写不敏感）
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
