#!/usr/bin/env bash
# ============================================================================
# scripts/verify-nickname.sh —— 昵称 + 作者字段验收（契约 §3.3 / §3.3.1）
#
# 覆盖：
#   昵称 —— 默认值（用户名）、设置、清除回退、长度边界、非字符串
#   作者字段 —— 所有身份都只有 author_nickname；author_email 已彻底移除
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
  -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"pass12345\"}"; }
login() { curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"pass12345\"}" | jget .token; }
me_id() { curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $1" | jget .user.id; }

echo "=== 昵称 + 作者字段验收 ==="

TAG=$$
A_USERNAME="nk-a-$TAG"
B_USERNAME="nk-b-$TAG"
signup "$A_USERNAME"; signup "$B_USERNAME"

ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}; ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
[ -n "$TADM" ] || { echo "❌ admin 登录失败"; exit 1; }

A_ID=$(me_id "$(login "$A_USERNAME")")
B_ID=$(me_id "$(login "$B_USERNAME")")
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$A_ID/role" -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TA=$(login "$A_USERNAME"); TB=$(login "$B_USERNAME")

echo
echo "--- 1. 默认昵称 = 用户名 ---"
check "GET /api/me 初始 nickname 为 null" "$(req GET /api/me "$TA" >/dev/null; jget .user.nickname < "$BODY")" ""
check "GET /api/me 的 display_name 为用户名" "$(jget .user.display_name < "$BODY")" "nk-a-$TAG"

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
check "清除后 display_name 回退用户名" "$(jget .user.display_name < "$BODY")" "nk-a-$TAG"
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
echo "--- 4. 【核心】作者字段：email 已彻底移除，所有身份一致 ---"
# A 重新设昵称并发一条新闻
req PATCH /api/me "$TA" '{"nickname":"Editor-A"}' >/dev/null
check "A 发新闻 → 201" "$(req POST /api/news "$TA" '{"time":"2025-09-09T09:00:00Z","content":"PRIVACY-TEST"}')" 201
NEWS=$(jget .news.id < "$BODY")

# 所有身份看到的作者字段都一样：{ author_id, author_nickname }，没有 author_email
for who in "未登录:" "他人:$TB" "本人:$TA" "admin:$TADM"; do
  label="${who%%:*}"; tok="${who#*:}"
  req GET '/api/news?limit=100' "$tok" >/dev/null
  check "$label：字段里无 author_email" \
    "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log(r&&('author_email' in r)?'yes':'no')})" < "$BODY")" no
  check "$label：字段里无 author_username" \
    "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log(r&&('author_username' in r)?'yes':'no')})" < "$BODY")" no
  check "$label：author_nickname 相同" \
    "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.news.find(x=>x.id===$NEWS);console.log(r?.author_nickname==='Editor-A'?'yes':'no')})" < "$BODY")" yes
done

echo
echo "--- 5. 其它栏目同样没有 email ---"
req POST /api/biographies "$TA" '{"title":"NICK-BIO","content":"x"}' >/dev/null
BIO=$(jget .biography.id < "$BODY")
req GET "/api/biographies/$BIO" "" >/dev/null
check "纪传详情：无 author_email" "$(lacks_field "$BODY" .biography author_email)" yes
check "纪传详情：有 author_nickname" "$(req GET "/api/biographies/$BIO" "" >/dev/null; jget .biography.author_nickname < "$BODY")" "Editor-A"
req GET "/api/biographies/$BIO" "$TADM" >/dev/null
check "纪传详情(admin)：无 author_email" "$(lacks_field "$BODY" .biography author_email)" yes

req POST /api/posts "$TA" '{"content":"nick post"}' >/dev/null
POST_ID=$(jget .post.id < "$BODY")
check "讨论区：无 author_email" "$(req GET '/api/posts?limit=100' "" >/dev/null; node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.posts.find(x=>x.id===$POST_ID);console.log(r&&('author_email' in r)?'yes':'no')})" < "$BODY")" no
check "讨论区：有 author_nickname" "$(req GET '/api/posts?limit=100' "" >/dev/null; node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const r=o.posts.find(x=>x.id===$POST_ID);console.log(r?.author_nickname==='Editor-A'?'yes':'no')})" < "$BODY")" yes

echo
echo "--- 6. 管理页用户列表用 username ---"
# 服务端把 limit 上限收在 100，测试账号又会随回归累积到列表深处，
# 只取第一页会「查不到该用户 → 误判字段缺失」。这里翻页取全量。
: > /tmp/nk_users.json
_offset=0
while : ; do
  req GET "/api/admin/users?limit=100&offset=$_offset" "$TADM" >/dev/null
  cat "$BODY" >> /tmp/nk_users.json
  _got=$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).users.length)}catch{console.log(0)}})" < "$BODY")
  [ "$_got" -lt 100 ] && break
  _offset=$((_offset + 100))
  [ "$_offset" -gt 5000 ] && break
done
node -e "
const fs=require('fs');
const chunks=fs.readFileSync('/tmp/nk_users.json','utf8').split(/(?<=\})\s*(?=\{)/);
const users=[];
for(const c of chunks){ try{ const o=JSON.parse(c); if(Array.isArray(o.users)) users.push(...o.users); }catch{} }
fs.writeFileSync('/tmp/nk_users_flat.json', JSON.stringify({users}));
"
cp /tmp/nk_users_flat.json "$BODY"
check "管理页用户列表：含 username" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const u=o.users.find(x=>x.username==='nk-a-$TAG');console.log(u&&('username' in u)?'yes':'no')})" < "$BODY")" yes
check "管理页用户列表：无 email" "$(node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);const u=o.users.find(x=>x.username==='nk-a-$TAG');console.log(u&&('email' in u)?'yes':'no')})" < "$BODY")" no

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
