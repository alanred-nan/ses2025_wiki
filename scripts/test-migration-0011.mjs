#!/usr/bin/env node
// ============================================================================
// scripts/test-migration-0011.mjs
//
// 在**本地 D1**上复现线上遗留的 news_events 结构（无 time_mode、range_end NOT
// NULL、time 是日期串、带 sort_position），然后跑真实迁移 0011，验证：
//   · 迁移能执行成功（不报 no such column: time_mode）
//   · 数据零丢失、字段映射正确、sort_position 已删除、time_mode 合法
//
// 用法：node scripts/test-migration-0011.mjs
// ============================================================================

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TMP = join(ROOT, '.tmp')
if (!existsSync(TMP)) mkdirSync(TMP, { recursive: true })
// Windows 下 wrangler 需要 TMPDIR 指向项目内，否则报「CreateDirectory: 拒绝访问」
const env = { ...process.env, TMPDIR: TMP, TMP, TEMP: TMP }

const NPM = process.platform === 'win32' ? 'npx.cmd' : 'npx'
// Windows 下 .cmd 不能直接 execFileSync（EINVAL），统一用 node 跑本地 wrangler 入口
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const run = (args) => execFileSync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

const d1raw = (sql, local = true) =>
  run(['d1', 'execute', 'class-history', local ? '--local' : '--remote', `--command=${sql}`])
// wrangler 会先打印横幅，从第一个 '[' 开始截 JSON
const d1 = (sql, local = true) => {
  const out = d1raw(sql, local)
  const i = out.indexOf('[')
  if (i < 0) throw new Error('无法解析 wrangler 输出：\n' + out)
  return JSON.parse(out.slice(i))
}

let pass = 0, fail = 0
const ok = (m) => { pass++; console.log(`  ✅ ${m}`) }
const bad = (m) => { fail++; console.log(`  ❌ ${m}`) }

// --- 0. 清空本地 D1 状态，保证可重复执行 ---------------------------------
console.log('=== 清空本地 D1 状态 ===')
try {
  rmSync(join(ROOT, '.wrangler', 'state'), { recursive: true, force: true })
  ok('本地 D1 状态已清空')
} catch (e) {
  bad(`清空失败：${e.message}`)
}

// --- 1. 建库（schema.sql：线上老库之外的「标准新库」） ---------------------
console.log('=== 准备本地 D1（schema.sql 建库）===')
try {
  run(['d1', 'execute', 'class-history', '--local', '--file=./schema.sql'])
  ok('schema.sql 建库成功')
} catch (e) {
  bad(`schema.sql 建库失败：${e.message}`)
  process.exit(1)
}

// --- 2. 把 news_events 换成线上遗留结构 + 造几条数据 -----------------------
console.log('=== 模拟线上遗留结构（无 time_mode / range_end NOT NULL / time=日期串）===')
const legacy = `
DROP TABLE IF EXISTS news_events;
INSERT OR IGNORE INTO users (id,username,password_hash,role) VALUES (2,'legacy-u2','x','admin');
CREATE TABLE news_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,
  range_end     TEXT NOT NULL,
  time_label    TEXT CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50),
  sort_position INTEGER CHECK (sort_position IS NULL OR sort_position >= 0),
  location      TEXT,
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO news_events (id,time,range_end,time_label,sort_position,location,content,author_id,visibility,created_at)
VALUES (1,'2026-12-12','2026-12-12',NULL,0,NULL,'遗留单天行',2,'public','2026-12-12 02:13:12'),
       (2,'2025-10-19','2025-10-20','班会课',NULL,NULL,'遗留区间行',2,'public','2026-12-16 10:25:52');
`
try {
  d1(legacy)
  ok('遗留结构 + 2 行数据就绪')
} catch (e) {
  bad(`遗留结构准备失败：${e.message}`)
  process.exit(1)
}

// --- 3. 把 0001~0010 标记为已应用（线上已经记录过），只留 0011 待执行 ------
console.log('=== 标记 0001~0010 已应用，只让 0011 执行 ===')
try {
  d1(`CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_post_hidden_users.sql'),('0002_token_version_and_revisions.sql'),('0003_content_hidden_users.sql'),('0004_user_nickname.sql'),('0005_feedbacks.sql'),('0006_users_username.sql'),('0007_news_time_label.sql'),('0008_news_sort_position.sql'),('0009_news_sort_position_allow_zero.sql'),('0010_news_time_mode.sql');`)
  ok('0001~0010 已标记')
} catch (e) {
  bad(`标记失败：${e.message}`)
}

// --- 4. 跑真实迁移 --------------------------------------------------------
console.log('=== 执行 npm run db:migrate（本地）===')
try {
  const out = run(['d1', 'migrations', 'apply', 'class-history', '--local'])
  console.log(out.trim().split('\n').slice(-6).join('\n'))
  ok('迁移 0011 执行成功')
} catch (e) {
  bad(`迁移失败：${e.message}`)
  process.exit(1)
}

// --- 5. 校验结果 ----------------------------------------------------------
console.log('=== 校验结果 ===')
const info = d1('PRAGMA table_info(news_events)')
const colNames = info[0].results.map(r => r.name)
colNames.includes('time_mode') ? ok('time_mode 已存在') : bad('time_mode 缺失')
colNames.includes('sort_position') ? bad('sort_position 未删除') : ok('sort_position 已删除')
colNames.includes('range_end') ? ok('range_end 存在') : bad('range_end 缺失')

const rows = d1('SELECT id,time,time_mode,range_end,time_label,content FROM news_events ORDER BY id')
const list = rows[0].results
list.length === 2 ? ok(`行数正确（${list.length}）`) : bad(`行数异常（${list.length}）`)
list.every(r => ['exact', 'day', 'range'].includes(r.time_mode)) ? ok('time_mode 取值合法') : bad('time_mode 非法')
list.every(r => r.time.includes('T')) ? ok('time 已归一为 ISO') : bad('time 未归一')
list.find(r => r.id === 1)?.time_mode === 'day' ? ok('遗留单天行 → day') : bad('遗留单天行映射错误')
list.find(r => r.id === 2)?.time_mode === 'range' ? ok('遗留区间行 → range') : bad('遗留区间行映射错误')
list.find(r => r.id === 2)?.range_end === '2025-10-20' ? ok('区间行 range_end 保留') : bad('区间行 range_end 丢失')
list.find(r => r.id === 1)?.time_label === null ? ok('time_label 保留') : bad('time_label 异常')
list.every(r => r.content) ? ok('content 保留') : bad('content 丢失')

console.log(`\n=== 通过 ${pass} 条，失败 ${fail} 条 ===`)
process.exit(fail ? 1 : 0)
