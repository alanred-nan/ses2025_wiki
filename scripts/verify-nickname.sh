#!/usr/bin/env bash
# ============================================================================
# scripts/verify-nickname.sh —— 昵称 + 邮箱隐私收窄验收（契约 §3.3 / §3.3.1）
#
# 覆盖：
#   昵称 —— 默认值（邮箱前缀）、设置、清除回退、长度边界、非字符串
#   隐私 —— 未登录 / 他人 拿不到 author_email；admin 与本人能拿到
#   nickname 长度 —— 1 / 20 / 21 字符边界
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
# 字段是否存在（存在即 yes，含值为 null 的情况）
has_field() { # has_field <json-file> <expr>
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);const v=eval('o$1');console.log(v===undefined?'no':'yes')}catch(e){console.log('ERR:'+e.message)}})" < "$1"
}
# 判定「字段确实缺失」—— 用 in 运算符，不受 null 影响
lacks_field() { # lacks_field <json-file> <parent-expr> <key>
  local file=$1 expr=$2 key=$3
  node -e "
    const key = process.argv[1], expr = process.argv[2]
    let s = ''
    process.stdin.on('data', (d) => (s += d)).on('end', () => {
      try {
        const o = JSON.parse(s)
        const p = eval('o' + expr)
        console.log(p && Object.prototype.hasOwnProperty.call(p, key) ? 'no' : 'yes')
      } catch (e) { console.log('ERR:' + e.message) }
    })
  " "$key" "$expr" < "$file"
}

BODY=/tmp/nick.json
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
  -H 'content-type: application/json' -d "{\"email\":\"$1\",\"password\":\"pass12345\"}"; }
login() { curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$1\",\"password\":\"pass12345\"}" | jget .token; }
me_id() { curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $1" | jget .user.id; }

echo "=== 昵称 + 邮箱隐私收窄验收 ==="

TAG=$$
A_EMAIL="nk-a-$TAG@test.local"
B_EMAIL="nk-b-$TAG@test.local"
signup "$A_EMAIL"; signup "$B_EMAIL"

ADMIN_EMAIL="${SEED_ADMIN_EMAIL:-admin@test.local}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_EMAIL=${ADMIN_EMAIL:-admin@test.local}; ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
[ -n "$TADM" ] || { echo "❌ admin 登录失败"; exit 1; }

A_ID=$(me_id "$(login "$A_EMAIL")")
B_ID=$(me_id "$(login "$B_EMAIL")")
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$A_ID/role" -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TA=$(login "$A_EMAIL"); TB=$(login "$B_EMAIL")

echo
echo "--- 1. 默认昵称 = 邮箱前缀 ---"
check "GET /api/me 初始 nickname 为 null" "$(req GET /api/me "$TA" >/dev/null; jget .user.nickname < "$BODY")" ""
check "GET /api/me 的 display_name 为邮箱前缀" "$(jget .user.display_name < "$BODY")" "nk-a-$TAG"

echo
echo "--- 2. 设置昵称 ---"
check "PATCH 设置昵称 → 200" "$(req PATCH /api/me "$TA" '{"nickname":"Alice"}')" 200
check "返回 nickname=Alice" "$(jget .user.nickname < "$BODY")" Alice
check "display_name=Alice" "$(jget .user.display_name < "$BODY")" Alice
check "GET /api/me 持久化" "$(req GET /api/me "$TA" >/dev/null; jget .user.nickname < "$BODY")" Alice

echo
echo "--- 3. 长度与类型校验 ---"
check "空串 = 清除（200）" "$(req PATCH /api/me "$TA" '{"nickname":""}')" 200
check "清除后 nickname 为 null" "$(req GET /api/me "$TA" >/dev/null; jget .user.nickname < "$BODY")" ""
check "清除后 display_name 回退邮箱前缀" "$(jget .user.display_name < "$BODY")" "nk-a-$TAG"
N1=$(node -e "process.stdout.write('x')")
N20=$(node -e "process.stdout.write('y'.repeat(20))")
N21=$(node -e "process.stdout.write('z'.repeat(21))")
check "1 字符 → 200" "$(req PATCH /api/me "$TA" "{\"nickname\":\"$N1\"}")" 200
check "20 字符（边界）→ 200" "$(req PATCH /api/me "$TA" "{\"nickname\":\"$N20\"}")" 200
check "21 字符 → 400" "$(req PATCH /api/me "$TA" "{\"nickname\":\"$N21\"}")" 400
check "非字符串 → 400" "$(req PATCH /api/me "$TA" '{"nickname":123}')" 400
check "缺字段 → 400" "$(req PATCH /api/me "$TA" '{}')" 400
check "全空格视为空（清除）→ 200" "$(req PATCH /api/me "$TA" '{"nickname":"   "}')" 200
check "匿名 PATCH → 401" "$(req PATCH /api/me "" '{"nickname":"x"}')" 401

echo
echo "--- 4. 【核心】邮箱只给 admin 与本人 ---"
# A 重新设昵称并发一条新闻
req PATCH /api/me "$TA" '{"nickname":"Editor-A"}' >/dev/null
check "A 发新闻 → 201" "$(req POST /api/news "$TA" '{"time":"2025-09-09T09:00:00Z","content":"PRIVACY-TEST"}')" 201
NEWS=$(jget .news.id < "$BODY")

# 未登录
req GET '/api/news?limit=100' "" >/dev/null
check "未登录：有 author_nickname" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log(r&&r.author_nickname?'yes':'no')})" < "$BODY")" yes
check "未登录：无 author_email" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log('author_email' in r?'yes':'no')})" < "$BODY")" no

# 他人（B）
req GET '/api/news?limit=100' "$TB" >/dev/null
check "他人：无 author_email" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log('author_email' in r?'yes':'no')})" < "$BODY")" no
check "他人：看得到 author_nickname" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log(r?.author_nickname==='Editor-A'?'yes':'no')})" < "$BODY")" yes

# 本人（A）
req GET '/api/news?limit=100' "$TA" >/dev/null
check "本人：有 author_email" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log('author_email' in r?'yes':'no')})" < "$BODY")" yes

# admin
req GET '/api/news?limit=100' "$TADM" >/dev/null
check "admin：有 author_email" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log('author_email' in r?'yes':'no')})" < "$BODY")" yes

echo
echo "--- 5. 其它栏目同样收窄 ---"
req POST /api/biographies "$TA" '{"title":"NICK-BIO","content":"x"}' >/dev/null
BIO=$(jget .biography.id < "$BODY")
req GET "/api/biographies/$BIO" "" >/dev/null
check "纪传详情：未登录无 author_email" "$(lacks_field "$BODY" .biography author_email)" yes
check "纪传详情：有 author_nickname" "$(req GET "/api/biographies/$BIO" "" >/dev/null; jget .biography.author_nickname < "$BODY")" "Editor-A"
req GET "/api/biographies/$BIO" "$TADM" >/dev/null
check "纪传详情：admin 有 author_email" "$(lacks_field "$BODY" .biography author_email)" no

req POST /api/posts "$TA" '{"content":"nick post"}' >/dev/null
POST_ID=$(jget .post.id < "$BODY")
check "讨论区：未登录无 author_email" "$(req GET '/api/posts?limit=100' "" >/dev/null; node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.posts.find(x=>x.id===$POST_ID);console.log(r&&('author_email' in r)?'yes':'no')})" < "$BODY")" no
check "讨论区：未登录有 author_nickname" "$(req GET '/api/posts?limit=100' "" >/dev/null; node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.posts.find(x=>x.id===$POST_ID);console.log(r?.author_nickname==='Editor-A'?'yes':'no')})" < "$BODY")" yes

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
