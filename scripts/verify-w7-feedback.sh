#!/usr/bin/env bash
# ============================================================================
# scripts/verify-w7-feedback.sh —— 反馈闭环验收（契约 §4.6）
#
# 覆盖：
#   提交侧  —— 匿名 401、read-only 403、co-creator 201、admin 201、
#              content 空/超长 400、user_id 伪造被忽略
#   读取侧  —— 匿名 401、read-only 403、co-creator 403（提交者本人也看不到）、
#              admin 200、status 非法值 400、status 过滤生效
#   标记侧  —— 非 admin 403、admin 200、resolved_at 写入、
#              重复标记幂等且保留首次时间、回退 open 清空 resolved_at、
#              非法 id 404、不存在 id 404、status 非法 400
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

# 从响应体取 JSON 字段（路径写法：.feedback.id / .total）
jget() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);const v=eval('o$1');console.log(v===undefined||v===null?'':v)}catch{console.log('')}})"; }

BODY=/tmp/w7body.json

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

set_role() { # set_role <admin_token> <user_id> <role>
  curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$2/role" \
    -H "authorization: Bearer $1" -H 'content-type: application/json' -d "{\"role\":\"$3\"}"
}

echo "=== W7 反馈闭环验收（契约 §4.6）==="

# ---------------------------------------------------------------------------
# 准备三个身份：read-only / co-creator / admin
# ---------------------------------------------------------------------------
TAG=$$
RO_USERNAME="fb-ro-$TAG"
CO_USERNAME="fb-co-$TAG"
signup "$RO_USERNAME" >/dev/null
signup "$CO_USERNAME" >/dev/null

ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
if [ -z "$TADM" ]; then
  echo "❌ admin 登录失败，请确认 .dev.vars 的 SEED_ADMIN_* 与库里一致（先跑 npm run db:seed-admin）"
  exit 1
fi

TRO=$(login "$RO_USERNAME")
TCO=$(login "$CO_USERNAME")
RO_ID=$(me_id "$TRO")
CO_ID=$(me_id "$TCO")

# 提升 CO 为 co-creator，并用新 token（role 变更后的快照已过时）
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$CO_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TCO=$(login "$CO_USERNAME")

echo
echo "--- 1. 提交侧（POST /api/feedback）---"
check "匿名提交 → 401"          "$(req POST /api/feedback "" '{"content":"hi"}')" 401
check "read-only 提交 → 403"    "$(req POST /api/feedback "$TRO" '{"content":"hi"}')" 403
check "co-creator 提交 → 201"   "$(req POST /api/feedback "$TCO" '{"content":"请给新闻页加分页"}')" 201
FB_ID=$(jget .feedback.id < "$BODY")
check "返回 status=open"        "$(jget .feedback.status < "$BODY")" open
check "返回 author_username 正确"  "$(jget .feedback.author_username < "$BODY")" "$CO_USERNAME"
check "返回 resolved_at 为 null" "$(jget .feedback.resolved_at < "$BODY")" ""

check "admin 也能提交 → 201"    "$(req POST /api/feedback "$TADM" '{"content":"admin 自己提一条"}')" 201

check "content 为空 → 400"      "$(req POST /api/feedback "$TCO" '{"content":"   "}')" 400
check "content 缺失 → 400"      "$(req POST /api/feedback "$TCO" '{}')" 400
check "content 非字符串 → 400"  "$(req POST /api/feedback "$TCO" '{"content":123}')" 400
LONG=$(node -e "process.stdout.write('x'.repeat(1001))")
check "content 超 1000 → 400"   "$(req POST /api/feedback "$TCO" "{\"content\":\"$LONG\"}")" 400
EDGE=$(node -e "process.stdout.write('y'.repeat(1000))")
check "content 恰好 1000 → 201" "$(req POST /api/feedback "$TCO" "{\"content\":\"$EDGE\"}")" 201
EDGE_ID=$(jget .feedback.id < "$BODY")

# 伪造 user_id：必须落成提交者本人
req POST /api/feedback "$TCO" '{"content":"伪造 user_id 测试","user_id":1}' >/dev/null
FORGED_ID=$(jget .feedback.id < "$BODY")
check "伪造 user_id 落为本人 id" "$(jget .feedback.user_id < "$BODY")" "$CO_ID"
check "伪造 user_id 未变成 1"    "$([ "$(jget .feedback.user_id < "$BODY")" != "1" ] && echo yes)" yes

echo
echo "--- 2. 读取侧（GET /api/feedback）---"
check "匿名读列表 → 401"            "$(req GET '/api/feedback' "")" 401
check "read-only 读列表 → 403"      "$(req GET '/api/feedback' "$TRO")" 403
check "co-creator 读列表 → 403"     "$(req GET '/api/feedback' "$TCO")" 403
check "admin 读列表 → 200"          "$(req GET '/api/feedback' "$TADM")" 200
TOTAL_ALL=$(jget .total < "$BODY")
check "列表含 feedbacks 数组"       "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(Array.isArray(o.feedbacks)?'yes':'no')})" < "$BODY")" yes

check "status 非法值 → 400"         "$(req GET '/api/feedback?status=bogus' "$TADM")" 400
check "status=open → 200"           "$(req GET '/api/feedback?status=open' "$TADM")" 200
OPEN_TOTAL=$(jget .total < "$BODY")
check "open 总数 ≤ 全部总数"        "$([ "$OPEN_TOTAL" -le "$TOTAL_ALL" ] && echo yes)" yes
check "open 列表内均为 open"        "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(o.feedbacks.every(f=>f.status==='open')?'yes':'no')})" < "$BODY")" yes

check "limit=abc → 400"             "$(req GET '/api/feedback?limit=abc' "$TADM")" 400
req GET '/api/feedback?limit=1' "$TADM" >/dev/null
check "limit=1 生效"                "$(jget '.feedbacks.length' < "$BODY")" 1

echo
echo "--- 3. 标记侧（PATCH /api/feedback/:id）---"
check "匿名标记 → 401"              "$(req PATCH "/api/feedback/$FB_ID" "" '{"status":"done"}')" 401
check "read-only 标记 → 403"        "$(req PATCH "/api/feedback/$FB_ID" "$TRO" '{"status":"done"}')" 403
check "co-creator 标记 → 403"       "$(req PATCH "/api/feedback/$FB_ID" "$TCO" '{"status":"done"}')" 403
check "admin 标记 done → 200"       "$(req PATCH "/api/feedback/$FB_ID" "$TADM" '{"status":"done"}')" 200
check "标记后 status=done"          "$(jget .feedback.status < "$BODY")" done
RESOLVED_AT=$(jget .feedback.resolved_at < "$BODY")
check "resolved_at 已写入"          "$([ -n "$RESOLVED_AT" ] && echo yes)" yes

sleep 1
check "重复标记 done → 200（幂等）" "$(req PATCH "/api/feedback/$FB_ID" "$TADM" '{"status":"done"}')" 200
check "重复标记保留首次 resolved_at" "$(jget .feedback.resolved_at < "$BODY")" "$RESOLVED_AT"

check "回退 open → 200"             "$(req PATCH "/api/feedback/$FB_ID" "$TADM" '{"status":"open"}')" 200
check "回退后 status=open"          "$(jget .feedback.status < "$BODY")" open
check "回退后 resolved_at 清空"     "$(jget .feedback.resolved_at < "$BODY")" ""

check "status 非法 → 400"           "$(req PATCH "/api/feedback/$FB_ID" "$TADM" '{"status":"whatever"}')" 400
check "status 缺失 → 400"           "$(req PATCH "/api/feedback/$FB_ID" "$TADM" '{}')" 400
check "不存在 id → 404"             "$(req PATCH '/api/feedback/999999' "$TADM" '{"status":"done"}')" 404
check "非整数 id → 404"             "$(req PATCH '/api/feedback/abc' "$TADM" '{"status":"done"}')" 404
check "负数 id → 404"               "$(req PATCH '/api/feedback/-1' "$TADM" '{"status":"done"}')" 404

echo
echo "--- 4. 全链路可演示（提交 → admin 看到 → 标记 done）---"
req POST /api/feedback "$TCO" '{"content":"全链路演示：希望增加导出功能"}' >/dev/null
DEMO_ID=$(jget .feedback.id < "$BODY")
req GET '/api/feedback?status=open' "$TADM" >/dev/null
check "新反馈出现在 open 列表" \
  "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(o.feedbacks.some(f=>f.id===$DEMO_ID)?'yes':'no')})" < "$BODY")" yes
check "admin 标记该条 done → 200" "$(req PATCH "/api/feedback/$DEMO_ID" "$TADM" '{"status":"done"}')" 200
req GET '/api/feedback?status=done' "$TADM" >/dev/null
check "标记后出现在 done 列表" \
  "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(o.feedbacks.some(f=>f.id===$DEMO_ID)?'yes':'no')})" < "$BODY")" yes
req GET '/api/feedback?status=open' "$TADM" >/dev/null
check "标记后不在 open 列表" \
  "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(o.feedbacks.some(f=>f.id===$DEMO_ID)?'yes':'no')})" < "$BODY")" no

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
