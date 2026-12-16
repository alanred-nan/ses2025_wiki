#!/usr/bin/env bash
# ============================================================================
# scripts/verify-w6-delete.sh —— 删除功能验收（契约 §4.4 / §4.5.1 #8）
#
# 覆盖：本人可删、admin 可删任意、他人删除 403、匿名 401、不可见 404、
#       软删除对普通用户不可见、硬删除真的从库里消失。
#
# 需 dev 在 8791 端口：
#   npx wrangler dev --port 8791
# ============================================================================

BASE="${BASE:-http://127.0.0.1:8791}"
PASS=0
FAIL=0

ok()  { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  ❌ %s (期望 %s)\n     实际: %s\n' "$1" "$2" "$3"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$2" "$3"; fi }

jget() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);console.log(eval('o$1')??'')}catch{console.log('')}})"; }

req() { # req <method> <path> <token> <body>
  local m=$1 p=$2 t=$3 b=$4
  if [ -n "$b" ]; then
    curl -s -m 10 -o /tmp/d.json -w '%{http_code}' -X "$m" "$BASE$p" \
      -H 'content-type: application/json' ${t:+-H "authorization: Bearer $t"} -d "$b"
  else
    curl -s -m 10 -o /tmp/d.json -w '%{http_code}' -X "$m" "$BASE$p" \
      ${t:+-H "authorization: Bearer $t"}
  fi
}

signup() { curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "$BASE/api/signup" \
  -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"pass12345\"}"; }

login() { curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"$2\"}" | jget .token; }

me_id() { curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $1" | jget .user.id; }

UID_TAG=$$
A_USERNAME="del-a-$UID_TAG"
B_USERNAME="del-b-$UID_TAG"
signup "$A_USERNAME"; signup "$B_USERNAME"
TA=$(login "$A_USERNAME" "pass12345")
TB=$(login "$B_USERNAME" "pass12345")
ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
TADM=$(login "$ADMIN_USERNAME" "$ADMIN_PASS")

A_ID=$(me_id "$TA"); B_ID=$(me_id "$TB")

echo "== 0. 准备 =="
echo "  A=$A_ID  B=$B_ID  admin=$([ -n "$TADM" ] && echo yes || echo NO)"

# 让 A 成为 co-creator 才能写内容
if [ -n "$TADM" ]; then
  curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$A_ID/role" \
    -H "authorization: Bearer $TADM" -H 'content-type: application/json' \
    -d '{"role":"co-creator"}'
  TA=$(login "$A_USERNAME" "pass12345")  # 重新登录拿新 role
fi

echo
echo "== 1. Wiki（纪传）：本人可删 =="
WID=$(req POST /api/biographies "$TA" '{"title":"待删除的纪传","content":"正文"}' >/dev/null; jget .biography.id < /tmp/d.json)
check "A 新建纪传" "yes" "$([ -n "$WID" ] && echo yes || echo no)"

C=$(req DELETE "/api/biographies/$WID" "$TB")
check "B 删除 A 的纪传 → 403" "403" "$C"

C=$(req DELETE "/api/biographies/$WID" "")
check "匿名删除 → 401" "401" "$C"

C=$(req DELETE "/api/biographies/$WID" "$TA")
check "A 删除自己的纪传 → 204" "204" "$C"

C=$(req GET "/api/biographies/$WID" "$TA")
check "删除后查不到 → 404" "404" "$C"

echo
echo "== 2. 编年：同上 =="
EID=$(req POST /api/events "$TA" '{"title":"待删除的编年","content":"正文"}' >/dev/null; jget .event.id < /tmp/d.json)
check "A 新建编年" "yes" "$([ -n "$EID" ] && echo yes || echo no)"
check "B 删除 A 的编年 → 403" "403" "$(req DELETE "/api/events/$EID" "$TB")"
check "A 删除自己的编年 → 204" "204" "$(req DELETE "/api/events/$EID" "$TA")"

echo
echo "== 3. 新闻：硬删除 =="
NID=$(req POST /api/news "$TA" '{"time":"2025-06-01T10:00:00Z","content":"待删除的新闻"}' >/dev/null; jget .news.id < /tmp/d.json)
check "A 新建新闻" "yes" "$([ -n "$NID" ] && echo yes || echo no)"
check "B 删除 A 的新闻 → 403" "403" "$(req DELETE "/api/news/$NID" "$TB")"
check "A 删除自己的新闻 → 204" "204" "$(req DELETE "/api/news/$NID" "$TA")"
req GET "/api/news?limit=100" "" >/dev/null
GONE=$(jget ".news.some(n=>n.id===$NID)" < /tmp/d.json)
check "新闻已从列表消失" "false" "$GONE"

if [ -z "$TADM" ]; then
  echo
  echo "  ⚠️  无 admin token，跳过 admin 分支"
else
  echo
  echo "== 4. admin 可删除任何人的内容 =="
  WID2=$(req POST /api/biographies "$TA" '{"title":"admin 要删的","content":"正文"}' >/dev/null; jget .biography.id < /tmp/d.json)
  check "admin 删除 A 的纪传 → 204" "204" "$(req DELETE "/api/biographies/$WID2" "$TADM")"

  echo
  echo "== 5. 讨论区：软删除（契约 §4.5.1 #8，不做硬删除）=="
  PID=$(req POST /api/posts "$TA" '{"content":"待删除的帖子"}' >/dev/null; jget .post.id < /tmp/d.json)
  check "A 发帖" "yes" "$([ -n "$PID" ] && echo yes || echo no)"

  check "B 删除 A 的帖子 → 403" "403" "$(req DELETE "/api/posts/$PID" "$TB")"
  check "匿名删除帖子 → 401" "401" "$(req DELETE "/api/posts/$PID" "")"
  check "A 删除自己的帖子 → 204" "204" "$(req DELETE "/api/posts/$PID" "$TA")"

  req GET "/api/posts?limit=100" "$TB" >/dev/null
  VIS_B=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/d.json)
  check "软删除后对 B 不可见" "false" "$VIS_B"

  req GET "/api/posts?limit=100" "" >/dev/null
  VIS_ANON=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/d.json)
  check "软删除后对匿名不可见" "false" "$VIS_ANON"

  req GET "/api/posts?limit=100" "$TADM" >/dev/null
  VIS_ADM=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/d.json)
  check "admin 仍可见（可恢复）" "true" "$VIS_ADM"

  echo
  echo "== 6. 回复的软删除 =="
  PID2=$(req POST /api/posts "$TA" '{"content":"留着的帖子"}' >/dev/null; jget .post.id < /tmp/d.json)
  RID=$(req POST "/api/posts/$PID2/replies" "$TA" '{"content":"待删除的回复"}' >/dev/null; jget .reply.id < /tmp/d.json)
  check "B 删除 A 的回复 → 403" "403" "$(req DELETE "/api/replies/$RID" "$TB")"
  check "A 删除自己的回复 → 204" "204" "$(req DELETE "/api/replies/$RID" "$TA")"
  req GET "/api/posts?limit=100" "$TB" >/dev/null
  REV_GONE=$(jget ".posts.find(p=>p.id===$PID2)?.replies?.some(r=>r.id===$RID)" < /tmp/d.json)
  check "回复对 B 不可见" "false" "$REV_GONE"

  echo
  echo "== 7. 边界 =="
  check "删除不存在的纪传 → 404" "404" "$(req DELETE /api/biographies/999999 "$TADM")"
  check "删除不存在的帖子 → 404" "404" "$(req DELETE /api/posts/999999 "$TADM")"
  check "非法 id → 404" "404" "$(req DELETE /api/news/abc "$TADM")"
  check "重复删除已是软删的帖子 → 204（幂等）" "204" "$(req DELETE "/api/posts/$PID" "$TADM")"
fi

echo
echo "== 结果 =="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
