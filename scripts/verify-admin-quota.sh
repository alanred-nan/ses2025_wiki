#!/usr/bin/env bash
# ============================================================================
# scripts/verify-admin-quota.sh —— 讨论区 admin 发帖不限（契约 §4.5.1 规则 3.1）
#
# 覆盖：
#   admin   —— 连发 >3 条全部 201；quota 带 unlimited:true、limit/remaining 为 null
#   普通用户 —— 仍限 3 条，第 4 条 429（防止豁免改宽成"所有人不限"）
#   回复     —— 不论角色都不计入发帖额度
#   并发     —— admin 并发发帖也不应失败
#
# 需 dev 在 8791：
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

BODY=/tmp/aq.json
req() { local m=$1 p=$2 t=${3:-} b=${4:-}
  if [ -n "$b" ]; then
    curl -s -m 10 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      -H 'content-type: application/json' ${t:+-H "authorization: Bearer $t"} -d "$b"
  else
    curl -s -m 10 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      ${t:+-H "authorization: Bearer $t"}
  fi
}
signup() { curl -s -m 10 -o /dev/null -X POST "$BASE/api/signup" \
  -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"pass12345\"}"; }
login() { curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"pass12345\"}" | jget .token; }

echo "=== 讨论区 admin 发帖不限（契约 §4.5.1 规则 3.1）==="

TAG=$$
ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}; ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
[ -n "$TADM" ] || { echo "❌ admin 登录失败"; exit 1; }

# 清掉 admin 今天已有的帖子，让配额从 0 起算（否则受历史数据影响）
source scripts/_testenv.sh >/dev/null 2>&1
npx wrangler d1 execute class-history --local \
  --command="DELETE FROM posts WHERE user_id = (SELECT id FROM users WHERE username='$ADMIN_USERNAME') AND date(created_at,'+8 hours') = date('now','+8 hours')" >/dev/null 2>&1

echo
echo "--- 1. admin 连发 5 条（超过普通上限 3）---"
ADMIN_CODES=""
for i in 1 2 3 4 5; do
  ADMIN_CODES="$ADMIN_CODES$(req POST /api/posts "$TADM" "{\"content\":\"admin quota test $i\"}") "
done
# 用数组而非 set --，避免污染位置参数
read -r A1 A2 A3 A4 A5 <<< "$ADMIN_CODES"
check "第 1 条 201" "$A1" 201
check "第 2 条 201" "$A2" 201
check "第 3 条 201" "$A3" 201
check "第 4 条 201（关键：不受 3 条限制）" "$A4" 201
check "第 5 条 201" "$A5" 201

echo
echo "--- 2. admin 的 quota 形状 ---"
req GET '/api/posts?limit=1' "$TADM" >/dev/null
check "unlimited=true" "$(jget .quota.unlimited < "$BODY")" true
check "limit 为 null" "$(jget .quota.limit < "$BODY")" ""
check "remaining 为 null" "$(jget .quota.remaining < "$BODY")" ""
check "reset_at 为 null" "$(jget .quota.reset_at < "$BODY")" ""
check "used 仍如实统计（≥5）" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const q=JSON.parse(s).quota;console.log(q.used>=5?'yes':'no')})" < "$BODY")" yes

echo
echo "--- 3. 普通用户仍限 3 条（防豁免改宽）---"
U_USERNAME="aq-user-$TAG"
signup "$U_USERNAME"
TU=$(login "$U_USERNAME")
C1=$(req POST /api/posts "$TU" '{"content":"u1"}')
C2=$(req POST /api/posts "$TU" '{"content":"u2"}')
C3=$(req POST /api/posts "$TU" '{"content":"u3"}')
C4=$(req POST /api/posts "$TU" '{"content":"u4"}')
check "普通用户第 1 条 201" "$C1" 201
check "普通用户第 2 条 201" "$C2" 201
check "普通用户第 3 条 201" "$C3" 201
check "普通用户第 4 条 429" "$C4" 429

echo
echo "--- 4. 普通用户 quota 仍是 3 条上限 ---"
req GET '/api/posts?limit=1' "$TU" >/dev/null
check "unlimited=false" "$(jget .quota.unlimited < "$BODY")" false
check "limit=3" "$(jget .quota.limit < "$BODY")" 3
check "remaining=0" "$(jget .quota.remaining < "$BODY")" 0
check "reset_at 有值" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log(JSON.parse(s).quota.reset_at?'yes':'no')})" < "$BODY")" yes

echo
echo "--- 5. 回复不计入额度（普通用户额度用尽后仍可回复）---"
POST_ID=$(req GET '/api/posts?limit=1' "" >/dev/null; jget .posts[0].id < "$BODY")
check "额度用尽后仍能回复 → 201" "$(req POST "/api/posts/$POST_ID/replies" "$TU" '{"content":"reply after quota"}')" 201
check "回复后额度仍未变（remaining=0）" "$(req GET '/api/posts?limit=1' "$TU" >/dev/null; jget .quota.remaining < "$BODY")" 0
check "回复后仍发不了帖 → 429" "$(req POST /api/posts "$TU" '{"content":"still blocked"}')" 429

echo
echo "--- 6. admin 并发发帖不失败 ---"
# 每个并发请求写**独立文件**：多个 `>>` 同时追加同一文件会互相覆盖，
# 曾因此误判"只成功 3 条"（实际库里 8 条都在）。
CONC_DIR=$(mktemp -d)
for i in $(seq 1 8); do
  ( curl -s -m 15 -o /dev/null -w '%{http_code}' -X POST "$BASE/api/posts" \
      -H "authorization: Bearer $TADM" -H 'content-type: application/json' \
      -d "{\"content\":\"admin concurrent $i\"}" > "$CONC_DIR/$i" ) &
done
wait
OK201=$(cat "$CONC_DIR"/* | tr -d '\n' | grep -o '201' | wc -l | tr -d ' ')
LINES=$(ls "$CONC_DIR" | wc -l | tr -d ' ')
rm -rf "$CONC_DIR"
check "并发请求数 = 8" "$LINES" 8
check "8 个并发请求全部 201" "$OK201" 8

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
