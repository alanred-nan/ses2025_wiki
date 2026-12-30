#!/usr/bin/env bash
# ============================================================================
# scripts/verify-d1-param-limit.sh —— D1 绑定参数上限回归（V1.1 附带修复）
#
# 背景：D1（Cloudflare 的 SQLite）**每条语句最多绑 100 个参数**。
#   `WHERE id IN (?,?,…)` 的占位符数 = 列表长度，于是
#   「列表拉 100 条 + 再绑 1 个当前用户 id」= 101 → 整条查询 500：
#       D1_ERROR: too many SQL variables at offset N: SQLITE_ERROR
#
# 真实事故：GET /api/posts?limit=100 时，**已登录非 admin 用户整页 500**
#   （回复查询把 100 个 post_id + 1 个 user_id 一起绑上去）。
#   匿名用户正常（不绑 user_id）→ 更难复现，更像"随机故障"。
#
# 覆盖：
#   1. GET /api/posts?limit=100 —— 匿名 / 普通用户 / admin 三种身份都不得 500
#   2. GET /api/posts?limit=100 的回复区不得缺失（分块后要能拿到全部回复）
#   3. PATCH /api/content/:type/:id/hidden 传 120 个 user_id（3 参数/行 → 需分块）
#   4. PATCH /api/posts/:id/hidden 传 150 个 hidden_for_user_ids（batch 路径）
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
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$3" "$2"; fi; }

BODY=/tmp/d1p.json
req() { # req <method> <path> [token] [body]
  local m=$1 p=$2 t=${3:-} b=${4:-}
  if [ -n "$b" ]; then
    curl -s -m 20 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      -H 'content-type: application/json' ${t:+-H "authorization: Bearer $t"} -d "$b"
  else
    curl -s -m 20 -o "$BODY" -w '%{http_code}' -X "$m" "$BASE$p" \
      ${t:+-H "authorization: Bearer $t"}
  fi
}
signup() { curl -s -m 10 -o /dev/null -X POST "$BASE/api/signup" \
  -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"pass12345\"}"; }
login() { # login <username> <password>
  curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"$2\"}" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).token||'')}catch{console.log('')}})"; }

STAMP=$(date +%s)$$RANDOM
U_GUEST=''
U_NORMAL="d1p_u_$STAMP"
U_ADMIN="${SEED_ADMIN_USERNAME:-admintest}"
U_ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"

signup "$U_NORMAL"
TOKEN_NORMAL=$(login "$U_NORMAL" pass12345)
TOKEN_ADMIN=$(login "$U_ADMIN" "$U_ADMIN_PASS")

echo "=== 1. GET /api/posts?limit=100 三种身份 ==="

CODE=$(req GET '/api/posts?limit=100')
check "匿名 → 200" "$CODE" "200"

CODE=$(req GET '/api/posts?limit=100' "$TOKEN_NORMAL")
check "已登录普通用户 → 200" "$CODE" "200"

CODE=$(req GET '/api/posts?limit=100' "$TOKEN_ADMIN")
check "admin → 200" "$CODE" "200"

echo
echo "=== 2. 回复区完整性（分块查询后不能丢回复） ==="

# 造一条带 3 条回复的帖
PID=$(req POST '/api/posts' "$TOKEN_NORMAL" '{"content":"d1 param 测试帖"}' >/dev/null; \
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).post.id)}catch{console.log('')}})" < "$BODY")
for i in 1 2 3; do
  req POST "/api/posts/$PID/replies" "$TOKEN_NORMAL" "{\"content\":\"d1 回复 $i\"}" >/dev/null
done

req GET '/api/posts?limit=100' "$TOKEN_NORMAL" >/dev/null
REPLY_COUNT=$(node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  try{
    const o=JSON.parse(s);
    const p=(o.posts||[]).find(x=>x.id===$PID);
    console.log((p&&p.replies)?p.replies.length:-1);
  }catch{console.log(-1)}
})" < "$BODY")
check "测试帖的 3 条回复都在" "$REPLY_COUNT" "3"

echo
echo "=== 3. 定向隐藏：120 个 user_id（每行 3 参数 → 必须分块插入） ==="

NID=$(req GET '/api/news?limit=1' "$TOKEN_ADMIN" >/dev/null; \
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).news[0].id)}catch{console.log('')}})" < "$BODY")
if [ -z "$NID" ] || [ "$NID" = "" ]; then
  echo "  ⚠️  库里没有新闻，跳过内容定向隐藏用例"
else
  IDS=$(node -e "console.log(JSON.stringify(Array.from({length:120},(_,i)=>i+1)))")
  CODE=$(req PATCH "/api/content/news/$NID/hidden" "$TOKEN_ADMIN" "{\"user_ids\":$IDS}")
  check "PATCH /api/content/news/:id/hidden（120 个 id）→ 200" "$CODE" "200"
  HIDDEN_N=$(node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  try{console.log((JSON.parse(s).hidden_for_user_ids||[]).length)}catch{console.log(-1)}
})" < "$BODY")
  check "  写入的隐藏名单条数正确" "$HIDDEN_N" "120"
fi

echo
echo "=== 4. 帖子定向隐藏：150 个 id（batch 路径） ==="

if [ -z "$PID" ] || [ "$PID" = "" ]; then
  echo "  ⚠️  造帖失败，跳过"
else
  IDS=$(node -e "console.log(JSON.stringify(Array.from({length:150},(_,i)=>i+1)))")
  CODE=$(req PATCH "/api/posts/$PID/hidden" "$TOKEN_ADMIN" "{\"hidden_for_user_ids\":$IDS}")
  check "PATCH /api/posts/:id/hidden（150 个 id）→ 200" "$CODE" "200"
  HIDDEN_N=$(node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  try{console.log(((JSON.parse(s).post||{}).hidden_for_user_ids||[]).length)}catch{console.log(-1)}
})" < "$BODY")
  check "  写入的隐藏名单条数正确" "$HIDDEN_N" "150"
fi

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
