#!/usr/bin/env bash
# ============================================================================
# scripts/verify-schema-sync.sh —— schema.sql 与 migrations 的一致性检查
#
# 防的是这个真实事故：
#   feedbacks 表只写在 schema.sql 里，没有对应迁移。本地因为反复
#   db:init 重建库所以有这张表，线上因为只在部署时跑过一次 schema.sql
#   而永久缺表 —— 表现为「管理员看全部反馈 500」，而且
#   `wrangler d1 migrations apply` 还会说 "No migrations to apply!"。
#
# 规则：schema.sql 里创建的每张表，都必须能由 migrations/ 组合出来；
#       否则老库永远追不上新库。
#
# 运行：bash scripts/verify-schema-sync.sh
# ============================================================================

set -u
cd "$(dirname "${BASH_SOURCE[0]}")/.."

PASS=0
FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s\n' "$1"; }

tables_in() { # tables_in <file...>
  grep -h 'CREATE TABLE IF NOT EXISTS' "$@" 2>/dev/null \
    | sed 's/CREATE TABLE IF NOT EXISTS //; s/ *(.*//; s/[[:space:]]*$//' \
    | sort -u
}

echo "=== schema.sql 与 migrations 一致性检查 ==="

SCHEMA_TABLES=$(tables_in schema.sql)
MIGRATION_TABLES=$(tables_in migrations/*.sql)

# 基础表（users / news_events / biographies / event_records / posts / post_replies）
# 在 W1 就随首次 db:init 建好了，线上的库都有。它们不需要迁移。
# 这份白名单是「首次部署时已存在」的表，只能减不能加 —— 新增表一律要迁移。
BASELINE="biographies
event_records
news_events
post_replies
posts
users"

for t in $SCHEMA_TABLES; do
  if echo "$BASELINE" | grep -qx "$t"; then
    continue
  fi
  if echo "$MIGRATION_TABLES" | grep -qx "$t"; then
    ok "表 $t 有对应迁移"
  else
    bad "表 $t 只存在于 schema.sql，**没有迁移** —— 老库永远建不出它"
  fi
done

# 反向：迁移里建了但 schema.sql 没有（新库会缺表）
for t in $MIGRATION_TABLES; do
  if echo "$SCHEMA_TABLES" | grep -qx "$t"; then
    ok "表 $t 在 schema.sql 中也有（新库可一次建对）"
  else
    bad "表 $t 只在 migrations 里，schema.sql 没有 —— 新库会缺它"
  fi
done

echo
if [ "$FAIL" -eq 0 ]; then
  echo "=== 通过 $PASS 条，失败 0 条 ==="
else
  echo "=== 通过 $PASS 条，失败 $FAIL 条 ==="
  echo
  echo "修复方式：给缺迁移的表补一个 migrations/00NN_<表名>.sql，"
  echo "         内容与本表在 schema.sql 里的定义保持一致。"
fi
[ "$FAIL" -eq 0 ]
