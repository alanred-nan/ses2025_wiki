#!/usr/bin/env bash
# ============================================================================
# scripts/verify-w8-snapshot-token.sh —— W8 验收
#
# 覆盖两块：
#   A. 保存快照（revisions）
#      - PUT 纪传/编年 → 快照录的是**旧内容**（不是新内容）
#      - 多次 PUT → 快照条数递增
#      - 删除新闻/纪传 → 删除前的内容被留存（误删可救）
#      - 快照**不含可见性**：收窄为 admin_only 后，旧内容不会因此可见
#   B. token_version 失效
#      - 改角色后，旧 token 立即 401
#      - 重新登录后恢复正常
#      - 重复提交相同角色**不**递增版本（不会无谓踢人下线）
#
# 需 dev 在 8791 端口：
#   npx wrangler dev --port 8791
# ============================================================================

set -u
BASE="${BASE:-http://127.0.0.1:8791}"
PASS=0
FAIL=0

ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s (期望 %s)\n     实际: %s\n' "$1" "$2" "$3"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$2" "$3"; fi }

jget() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);const v=eval('o$1');console.log(v===undefined||v===null?'':v)}catch{console.log('')}})"; }

BODY=/tmp/w8body.json

req() { # req <method> <path> <token> <body>
  local m=$1 p=$2 t=${3:-} b=${4:-}
  if [ -n "$b" ]; then
    curl -s -m 10 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      -H 'content-type: application/json' ${t:+-H "authorization: Bearer $t"} -d "$b"
  else
    curl -s -m 10 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      ${t:+-H "authorization: Bearer $t"}
  fi
}

signup() { curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "$BASE/api/signup" \
  -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"pass12345\"}"; }

login() { curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"pass12345\"}" | jget .token; }

me_id() { curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $1" | jget .user.id; }

# 直接查 D1（本地）：统计某篇的快照条数
rev_count() { # rev_count <type> <content_id>
  source scripts/_testenv.sh >/dev/null 2>&1
  npx wrangler d1 execute class-history --local \
    --command="SELECT count(*) AS n FROM revisions WHERE type='$1' AND content_id=$2" 2>/dev/null \
    | grep -oE '"n": [0-9]+' | head -1 | grep -oE '[0-9]+'
}

# 取最新一条快照的 content
rev_latest_content() { # rev_latest_content <type> <content_id>
  source scripts/_testenv.sh >/dev/null 2>&1
  npx wrangler d1 execute class-history --local \
    --command="SELECT content FROM revisions WHERE type='$1' AND content_id=$2 ORDER BY id DESC LIMIT 1" 2>/dev/null \
    | grep -oE '"content": "[^"]*"' | head -1 | sed 's/"content": "//; s/"$//'
}

echo "=== W8 验收（快照 + token_version）==="

TAG=$$
W_USERNAME="w8-co-$TAG"
signup "$W_USERNAME" >/dev/null

ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}
ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
if [ -z "$TADM" ]; then
  echo "❌ admin 登录失败（先跑 npm run db:seed-admin）"
  exit 1
fi

W_ID=$(me_id "$(login "$W_USERNAME")")
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$W_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TCO=$(login "$W_USERNAME")

echo
echo "--- A1. PUT 存的是旧内容 ---"
req POST /api/biographies "$TADM" '{"title":"W8快照A","content":"ORIGINAL"}' >/dev/null
BIO=$(jget .biography.id < "$BODY")

check "首次 PUT → 200"          "$(req PUT "/api/biographies/$BIO" "$TADM" '{"title":"W8快照A","content":"SECOND"}')" 200
check "快照条数 = 1"            "$(rev_count biographies "$BIO")" 1
check "快照内容是旧值 ORIGINAL"  "$(rev_latest_content biographies "$BIO")" "ORIGINAL"

check "再次 PUT → 200"          "$(req PUT "/api/biographies/$BIO" "$TADM" '{"title":"W8快照A","content":"THIRD"}')" 200
check "快照条数 = 2"            "$(rev_count biographies "$BIO")" 2
check "最新快照是 SECOND（上一版）" "$(rev_latest_content biographies "$BIO")" "SECOND"
check "主表当前是 THIRD"        "$(req GET "/api/biographies/$BIO" "$TADM" >/dev/null; jget .biography.content < "$BODY")" "THIRD"

echo
echo "--- A2. 编年同样有快照 ---"
req POST /api/events "$TADM" '{"title":"W8快照B","content":"EVT-OLD"}' >/dev/null
EVT=$(jget .event.id < "$BODY")
check "编年 PUT → 200"          "$(req PUT "/api/events/$EVT" "$TADM" '{"title":"W8快照B","content":"EVT-NEW"}')" 200
check "编年快照条数 = 1"        "$(rev_count events "$EVT")" 1
check "编年快照为旧值"          "$(rev_latest_content events "$EVT")" "EVT-OLD"

echo
echo "--- A3. 删除前留存（误删可救）---"
req POST /api/news "$TADM" '{"time":"2025-09-09T09:00:00Z","content":"NEWS-TO-DELETE"}' >/dev/null
NEWS=$(jget .news.id < "$BODY")
check "删除新闻 → 204"          "$(req DELETE "/api/news/$NEWS" "$TADM")" 204
check "删除后快照仍有一条"      "$(rev_count news "$NEWS")" 1
check "快照内容是删除前正文"    "$(rev_latest_content news "$NEWS")" "NEWS-TO-DELETE"

check "删除纪传 → 204"          "$(req DELETE "/api/events/$EVT" "$TADM")" 204
# 删前已有 1 条（PUT 时存的旧值）+ 删除时再存 1 条 = 2 条
check "编年删除后快照共 2 条（PUT + 删除）" "$(rev_count events "$EVT")" 2

echo
echo "--- A4. 快照不含可见性字段 ---"
# 快照表就没有 visibility 列，这里确认 schema 如此（避免将来有人加上去）
source scripts/_testenv.sh >/dev/null 2>&1
COLS=$(npx wrangler d1 execute class-history --local \
  --command="SELECT name FROM pragma_table_info('revisions')" 2>/dev/null | grep -oE '"name": "[a-z_]+"' | sed 's/"name": "//; s/"//')
echo "$COLS" | grep -qx 'visibility' && bad "revisions 不含 visibility 列" "无" "有" || ok "revisions 不含 visibility 列（历史快照不携带可读范围）"

echo
echo "--- B1. token_version 让旧 token 立即失效 ---"
T_USERNAME="w8-tv-$TAG"
signup "$T_USERNAME" >/dev/null
T1=$(login "$T_USERNAME")
TW_ID=$(me_id "$T1")
check "改角色前 /api/me → 200"        "$(req GET /api/me "$T1")" 200

curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$TW_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'

check "改角色后旧 token /api/me → 401" "$(req GET /api/me "$T1")" 401
check "改角色后旧 token 写操作 → 401"   "$(req POST /api/biographies "$T1" '{"title":"x","content":"y"}')" 401
check "旧 token 读公开列表仍可用（列表匿名可读）" "$(req GET /api/news "")" 200

T2=$(login "$T_USERNAME")
check "重新登录后 /api/me → 200"      "$(req GET /api/me "$T2")" 200
check "新 token 角色已是 co-creator"   "$(jget .user.role < "$BODY")" co-creator

echo
echo "--- B2. 同角色重复提交不递增版本（不无故踢人）---"
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$TW_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
check "重复设同角色后，现有 token 仍有效" "$(req GET /api/me "$T2")" 200

echo
echo "--- B3. 再改一次角色，token 又失效 ---"
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$TW_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"read-only"}'
check "第二次改角色后 token → 401"    "$(req GET /api/me "$T2")" 401

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
