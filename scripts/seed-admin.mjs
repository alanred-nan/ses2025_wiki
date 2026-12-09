#!/usr/bin/env node
// ============================================================================
// scripts/seed-admin.mjs —— 插入首个 admin 账号（W1 T6）
//
// 依据：concept/detailed-W1.md §6
//
// 为什么必须做：没有首个 admin，W2 的 PATCH /api/admin/users/:id/role 永远没人
// 能调用 —— 整个权限体系无法启动。
//
// 用法（先 cp .dev.vars.example .dev.vars 并填 SEED_ADMIN_*）：
//   node scripts/seed-admin.mjs                  # 打印 SQL 到 stdout
//   node scripts/seed-admin.mjs > seed-admin.sql
//   npx wrangler d1 execute class-history --local --file=./seed-admin.sql
//   npx wrangler d1 execute class-history --local --file=./seed-admin.sql --remote  # W5
//
// 或一步到位（脚本自己调 wrangler，需 --run）：
//   node scripts/seed-admin.mjs --run --local
//
// 要点：
//   - 邮箱/密码只从环境变量读，不硬编码；不打印明文密码。
//   - 哈希复用 src/auth.js 的同一个 hashPassword()，与 API 完全一致
//     （两端算法不一致 = 登录必失败）。
//   - 幂等：INSERT ... ON CONFLICT(email) DO NOTHING，可重复执行。
// ============================================================================

import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

import { hashPassword } from '../src/auth.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// --- 极简 .dev.vars 解析（wrangler 的本地变量文件）--------------------------
function loadDevVars() {
  const path = resolve(ROOT, '.dev.vars')
  if (!existsSync(path)) return
  const text = readFileSync(path, 'utf8')
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    // 去掉成对引号
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    // 真实环境变量优先于 .dev.vars
    if (process.env[key] === undefined) process.env[key] = value
  }
}

// --- SQL 字面量转义（只用于 email / hash，都是我们生成的 ASCII 字符串）------
const sqlString = (value) => `'${String(value).replace(/'/g, "''")}'`

function fail(message) {
  console.error(`[seed-admin] 错误：${message}`)
  process.exit(1)
}

async function main() {
  loadDevVars()

  const args = process.argv.slice(2)
  const run = args.includes('--run')
  const remote = args.includes('--remote')

  const emailRaw = process.env.SEED_ADMIN_EMAIL
  const password = process.env.SEED_ADMIN_PASSWORD

  if (!emailRaw) fail('缺少 SEED_ADMIN_EMAIL（.dev.vars 或环境变量）')
  if (!password) fail('缺少 SEED_ADMIN_PASSWORD（.dev.vars 或环境变量）')
  if (password.length < 8) fail('SEED_ADMIN_PASSWORD 长度必须 ≥ 8')

  const email = emailRaw.trim().toLowerCase()
  if (!email.includes('@')) fail('SEED_ADMIN_EMAIL 格式不合法')

  const passwordHash = await hashPassword(password)

  const sql = [
    '-- 由 scripts/seed-admin.mjs 生成；含密码哈希，勿提交含真实密码的文件。',
    'INSERT INTO users (email, password_hash, role)',
    `VALUES (${sqlString(email)}, ${sqlString(passwordHash)}, 'admin')`,
    'ON CONFLICT(email) DO NOTHING;',
    '',
    '-- 校验：',
    '-- SELECT id, email, role, created_at FROM users WHERE role = \'admin\';',
    '',
  ].join('\n')

  if (!run) {
    process.stdout.write(sql)
    return
  }

  const sqlPath = resolve(ROOT, 'seed-admin.sql')
  const { writeFileSync } = await import('node:fs')
  writeFileSync(sqlPath, sql, 'utf8')

  const dbName = process.env.D1_DATABASE_NAME || 'class-history'
  const cmd = [
    'wrangler',
    'd1',
    'execute',
    dbName,
    remote ? '--remote' : '--local',
    `--file=${sqlPath}`,
  ]
  console.error(`[seed-admin] 执行：npx ${cmd.join(' ')}`)
  const result = spawnSync('npx', cmd, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) fail(`wrangler 退出码 ${result.status}`)
  console.error(`[seed-admin] 完成。种子 admin：${email}（role = admin）`)
}

main().catch((err) => fail(err?.stack ?? String(err)))
