#!/usr/bin/env bash
# ============================================================================
# scripts/verify-w6-targeted-hide.sh —— 按用户隐藏（语义 A）验收
#
# 需要 dev 在 8791 端口跑着：
#   npx wrangler dev --port 8791
# 用法：bash scripts/verify-w6-targeted-hide.sh
#
# 覆盖：定向隐藏只影响目标用户、全局+定向取或、admin 永远可见、
#       非 admin 越权 403、隐藏帖不可回复、恢复后可逆、入参校验。
# ============================================================================

BASE="${BASE:-http://127.0.0.1:8791}"
PASS=0
FAIL=0

ok()   { PASS=$((PASS+1)); printf '  ✅ %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  ❌ %s\n     实际: %s\n' "$1" "$2"; }
check() { # check <描述> <期望> <实际>
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (期望 $2)" "$3"; fi
}

jget() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);console.log(eval('o$1')??'')}catch{console.log('')}})"; }

req() { # req <method> <path> <token> <body>
  local m=$1 p=$2 t=$3 b=$4
  if [ -n "$b" ]; then
    curl -s -m 10 -o /tmp/r.json -w '%{http_code}' -X "$m" "$BASE$p" \
      -H 'content-type: application/json' ${t:+-H "authorization: Bearer $t"} -d "$b"
  else
    curl -s -m 10 -o /tmp/r.json -w '%{http_code}' -X "$m" "$BASE$p" \
      ${t:+-H "authorization: Bearer $t"}
  fi
}

login() {
  curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" | jget .token
}

signup() {
  curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "$BASE/api/signup" \
    -H 'content-type: application/json' -d "{\"email\":\"$1\",\"password\":\"$2\"}"
}

echo "== 0. 准备账号 =="
# 复用已有账号；已存在时 signup 返回 409 也不影响
A_EMAIL="hide-a-$$@test.local"; B_EMAIL="hide-b-$$@test.local"; C_EMAIL="hide-c-$$@test.local"
signup "$A_EMAIL" "pass12345" >/dev/null
signup "$B_EMAIL" "pass12345" >/dev/null
signup "$C_EMAIL" "pass12345" >/dev/null

TA=$(login "$A_EMAIL" "pass12345")
TB=$(login "$B_EMAIL" "pass12345")
TC=$(login "$C_EMAIL" "pass12345")
[ -n "$TA" ] && ok "A 登录拿到 token" || bad "A 登录" "空 token"
[ -n "$TB" ] && ok "B 登录拿到 token" || bad "B 登录" "空 token"

# admin 用种子账号（若未种子则跳过 admin 分支）
ADMIN_EMAIL="${SEED_ADMIN_EMAIL:-admin@test.local}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
TADM=$(login "$ADMIN_EMAIL" "$ADMIN_PASS")

A_ID=$(curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $TA" | jget .user.id)
B_ID=$(curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $TB" | jget .user.id)
C_ID=$(curl -s -m 10 "$BASE/api/me" -H "authorization: Bearer $TC" | jget .user.id)
echo "  A.id=$A_ID  B.id=$B_ID  C.id=$C_ID  admin=$([ -n "$TADM" ] && echo yes || echo NO)"

echo
echo "== 1. 非 admin 不能调用隐藏端点 =="
PID=$(req POST /api/posts "$TA" '{"content":"定向隐藏测试帖"}' >/dev/null; jget .post.id < /tmp/r.json)
check "A 发帖成功，拿到 id" "yes" "$([ -n "$PID" ] && echo yes || echo no)"

C1=$(req PATCH "/api/posts/$PID/hidden" "$TA" "{\"hidden_for_user_ids\":[$B_ID]}")
check "A 发起定向隐藏 → 403" "403" "$C1"

C2=$(req PATCH "/api/posts/$PID/hidden" "" "{\"hidden_for_user_ids\":[$B_ID]}")
check "匿名发起定向隐藏 → 401" "401" "$C2"

if [ -z "$TADM" ]; then
  echo "  ⚠️  无 admin token，跳过 2–6 的 admin 分支（先跑 scripts/seed-admin.mjs --run --local）"
else
  echo
  echo "== 2. admin 定向隐藏给 B =="
  C3=$(req PATCH "/api/posts/$PID/hidden" "$TADM" "{\"hidden_for_user_ids\":[$B_ID]}")
  check "admin 设置对 B 隐藏 → 200" "200" "$C3"
  check "响应带 hidden_for_user_ids" "$B_ID" "$(jget '.post.hidden_for_user_ids[0]' < /tmp/r.json)"

  echo
  echo "== 3. 关键断言：只有 B 看不到，其他人照常 =="
  req GET "/api/posts?limit=100" "$TA" >/dev/null
  HAS_A=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "A（发帖人）仍可见" "true" "$HAS_A"

  req GET "/api/posts?limit=100" "$TB" >/dev/null
  HAS_B=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "B（被定向）看不到" "false" "$HAS_B"

  req GET "/api/posts?limit=100" "$TC" >/dev/null
  HAS_C=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "C（无关用户）仍可见" "true" "$HAS_C"

  req GET "/api/posts?limit=100" "" >/dev/null
  HAS_ANON=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "匿名仍可见" "true" "$HAS_ANON"

  echo
  echo "== 4. total 口径：B 的 total 比 A 少 =="
  req GET "/api/posts?limit=1" "$TA" >/dev/null; TOTAL_A=$(jget .total < /tmp/r.json)
  req GET "/api/posts?limit=1" "$TB" >/dev/null; TOTAL_B=$(jget .total < /tmp/r.json)
  check "B 的 total < A 的 total" "true" "$([ "$TOTAL_B" -lt "$TOTAL_A" ] && echo true || echo false)"

  echo
  echo "== 5. 被定向隐藏的帖子不能回复 =="
  C5=$(req POST "/api/posts/$PID/replies" "$TB" '{"content":"B 想回复"}')
  check "B 回复被隐藏帖 → 404" "404" "$C5"
  C6=$(req POST "/api/posts/$PID/replies" "$TA" '{"content":"A 可以回复"}')
  check "A 回复自己的帖 → 201" "201" "$C6"

  echo
  echo "== 6. 全局 + 定向取「或」 =="
  C7=$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"is_hidden":true}')
  check "再加全局隐藏 → 200" "200" "$C7"
  req GET "/api/posts?limit=100" "$TC" >/dev/null
  HAS_C2=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "全局隐藏后 C 也看不到" "false" "$HAS_C2"
  req GET "/api/posts?limit=100" "$TADM" >/dev/null
  HAS_ADM=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "admin 始终可见" "true" "$HAS_ADM"

  echo
  echo "== 7. 可逆：恢复后 B 又能看到 =="
  C8=$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"is_hidden":false,"hidden_for_user_ids":[]}')
  check "全部恢复 → 200" "200" "$C8"
  req GET "/api/posts?limit=100" "$TB" >/dev/null
  HAS_B2=$(jget ".posts.some(p=>p.id===$PID)" < /tmp/r.json)
  check "B 恢复后可见" "true" "$HAS_B2"

  echo
  echo "== 8. 入参校验 =="
  check "hidden_for_user_ids 非数组 → 400" "400" \
    "$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"hidden_for_user_ids":"3"}')"
  check "含非正整数 → 400" "400" \
    "$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"hidden_for_user_ids":[1,"x"]}')"
  check "含 0 → 400" "400" \
    "$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"hidden_for_user_ids":[0]}')"
  check "空请求体 → 400" "400" \
    "$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{}')"
  check "不存在的帖子 → 404" "404" \
    "$(req PATCH "/api/posts/999999/hidden" "$TADM" "{\"hidden_for_user_ids\":[$B_ID]}")"

  echo
  echo "== 9. 不存在的 user id 被静默忽略 =="
  C9=$(req PATCH "/api/posts/$PID/hidden" "$TADM" '{"hidden_for_user_ids":[999999]}')
  check "指向不存在用户 → 200（静默过滤）" "200" "$C9"
  check "名单被过滤为空" "0" "$(jget '.post.hidden_for_user_ids.length' < /tmp/r.json)"

  echo
  echo "== 10. 定向隐藏回复 =="
  RID=$(req POST "/api/posts/$PID/replies" "$TA" '{"content":"给 C 看的回复"}' >/dev/null; jget .reply.id < /tmp/r.json)
  C10=$(req PATCH "/api/replies/$RID/hidden" "$TADM" "{\"hidden_for_user_ids\":[$C_ID]}")
  check "admin 定向隐藏回复给 C → 200" "200" "$C10"
  req GET "/api/posts?limit=100" "$TC" >/dev/null
  REV_C=$(jget ".posts.find(p=>p.id===$PID)?.replies?.some(r=>r.id===$RID)" < /tmp/r.json)
  check "C 看不到该回复" "false" "$REV_C"
  req GET "/api/posts?limit=100" "$TB" >/dev/null
  REV_B=$(jget ".posts.find(p=>p.id===$PID)?.replies?.some(r=>r.id===$RID)" < /tmp/r.json)
  check "B 仍能看到该回复" "true" "$REV_B"
fi

echo
echo "== 结果 =="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
