#!/usr/bin/env bash
# ============================================================================
# scripts/verify-hidden-users.sh —— 内容定向隐藏验收（契约 §4.8）
#
# 覆盖：
#   权限  —— 匿名 401、read-only/co-creator 403、admin 200
#   安全  —— 非法 type 404、注入式 type 404
#   校验  —— user_ids 非数组/非整数/缺字段 400
#   语义  —— 整组覆盖、空数组清除、幂等、不碰 updated_at、不存在 id 404
#   效果  —— 被隐藏者：列表不返回 + 详情 404（两个都要验！）
#             其他人：照常可见
#             admin：永远可见且带 hidden_for_user_ids
#   叠加  —— 与 visibility 档位取「或」，不是替代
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

BODY=/tmp/hid.json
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

# 列表里是否含某条
in_list() { # in_list <token> <type-path> <id-key> <id>
  local t=${1:-} path=$2 key=$3 id=$4
  req GET "$path?limit=100" "$t" >/dev/null
  ID_TARGET="$id" KEY="$key" node -e '
    let s=""
    process.stdin.on("data",d=>s+=d).on("end",()=>{
      try {
        const o = JSON.parse(s)
        const arr = o[process.env.KEY] || []
        console.log(arr.some((x) => x.id === Number(process.env.ID_TARGET)) ? "yes" : "no")
      } catch { console.log("err") }
    })
  ' < "$BODY"
}

echo "=== 内容定向隐藏验收（契约 §4.8）==="

TAG=$$
A_EMAIL="hid-a-$TAG@test.local"   # 会被隐藏的人
B_EMAIL="hid-b-$TAG@test.local"   # 对照组，不受影响
signup "$A_EMAIL"; signup "$B_EMAIL"

ADMIN_EMAIL="${SEED_ADMIN_EMAIL:-admin@test.local}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_EMAIL=${ADMIN_EMAIL:-admin@test.local}; ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
[ -n "$TADM" ] || { echo "❌ admin 登录失败"; exit 1; }

TA=$(login "$A_EMAIL"); TB=$(login "$B_EMAIL")
A_ID=$(me_id "$TA")

# 造三条内容（三种类型各一，均为 public）
req POST /api/news "$TADM" '{"time":"2025-07-01T00:00:00Z","content":"HIDDEN-NEWS"}' >/dev/null
NEWS=$(jget .news.id < "$BODY")
req POST /api/biographies "$TADM" '{"title":"HIDDEN-BIO","content":"正文"}' >/dev/null
BIO=$(jget .biography.id < "$BODY")
req POST /api/events "$TADM" '{"title":"HIDDEN-EVT","content":"正文"}' >/dev/null
EVT=$(jget .event.id < "$BODY")

echo
echo "--- 1. 权限 ---"
check "匿名设隐藏 → 401"        "$(req PATCH "/api/content/news/$NEWS/hidden" "" "{\"user_ids\":[$A_ID]}")" 401
check "read-only 设 → 403"      "$(req PATCH "/api/content/news/$NEWS/hidden" "$TA" "{\"user_ids\":[$A_ID]}")" 403
check "admin 设 → 200"          "$(req PATCH "/api/content/news/$NEWS/hidden" "$TADM" "{\"user_ids\":[$A_ID]}")" 200
check "响应回显名单"            "$(jget .hidden_for_user_ids[0] < "$BODY")" "$A_ID"

echo
echo "--- 2. type 白名单 ---"
check "type=users → 404"        "$(req PATCH '/api/content/users/1/hidden' "$TADM" "{\"user_ids\":[$A_ID]}")" 404
check "type=posts → 404"        "$(req PATCH '/api/content/posts/1/hidden' "$TADM" "{\"user_ids\":[$A_ID]}")" 404
check "type 注入串 → 404"       "$(req PATCH '/api/content/news;DROP/1/hidden' "$TADM" "{\"user_ids\":[$A_ID]}")" 404

echo
echo "--- 3. 入参校验 ---"
check "user_ids 非数组 → 400"   "$(req PATCH "/api/content/news/$NEWS/hidden" "$TADM" '{"user_ids":"1"}')" 400
check "user_ids 含非整数 → 400" "$(req PATCH "/api/content/news/$NEWS/hidden" "$TADM" '{"user_ids":["a"]}')" 400
check "user_ids 缺失 → 400"     "$(req PATCH "/api/content/news/$NEWS/hidden" "$TADM" '{}')" 400
check "不存在内容 → 404"        "$(req PATCH '/api/content/news/999999/hidden' "$TADM" "{\"user_ids\":[$A_ID]}")" 404
check "不存在 user 被静默丢弃"  "$(req PATCH "/api/content/news/$NEWS/hidden" "$TADM" '{"user_ids":[999999]}')" 200
# 空数组要判 length 而非取 [0]（jget 对空数组会返回空串，分不清“空数组”与“字段缺失”）
EMPTY_LEN=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o=JSON.parse(s);console.log(Array.isArray(o.hidden_for_user_ids)?o.hidden_for_user_ids.length:"not-array")})' < "$BODY")
check "丢弃后名单为空"          "$EMPTY_LEN" 0

echo
echo "--- 4. 【最关键】被隐藏者：列表与详情都看不到 ---"
# 先给三种类型都设上隐藏
req PATCH "/api/content/news/$NEWS/hidden" "$TADM" "{\"user_ids\":[$A_ID]}" >/dev/null
req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" "{\"user_ids\":[$A_ID]}" >/dev/null
req PATCH "/api/content/events/$EVT/hidden" "$TADM" "{\"user_ids\":[$A_ID]}" >/dev/null

check "A 的新闻列表不含该条"      "$(in_list "$TA" /api/news news "$NEWS")" no
check "A 的纪传列表不含该条"      "$(in_list "$TA" /api/biographies biographies "$BIO")" no
check "A 的编年列表不含该条"      "$(in_list "$TA" /api/events events "$EVT")" no

check "A 直接读纪传详情 → 404"    "$(req GET "/api/biographies/$BIO" "$TA")" 404
check "A 直接读编年详情 → 404"    "$(req GET "/api/events/$EVT" "$TA")" 404

echo
echo "--- 5. 对照：其他人一切照旧 ---"
check "B 的纪传列表含该条"        "$(in_list "$TB" /api/biographies biographies "$BIO")" yes
check "B 读纪传详情 → 200"        "$(req GET "/api/biographies/$BIO" "$TB")" 200
check "B 读编年详情 → 200"        "$(req GET "/api/events/$EVT" "$TB")" 200
check "匿名读纪传详情 → 200"      "$(req GET "/api/biographies/$BIO" "")" 200

echo
echo "--- 6. admin 永远可见且带名单 ---"
check "admin 纪传列表含该条"      "$(in_list "$TADM" /api/biographies biographies "$BIO")" yes
check "admin 读详情 → 200"        "$(req GET "/api/biographies/$BIO" "$TADM")" 200
req GET "/api/biographies?limit=100" "$TADM" >/dev/null
HAS_FIELD=$(ID_TARGET=$BIO node -e '
  let s = ""
  process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const o = JSON.parse(s)
    const row = (o.biographies || []).find((x) => x.id === Number(process.env.ID_TARGET))
    console.log(Array.isArray(row?.hidden_for_user_ids) ? "yes" : "no")
  })
' < "$BODY")
check "admin 列表带 hidden_for_user_ids" "$HAS_FIELD" yes

echo
echo "--- 7. 整组覆盖 / 清除 ---"
check "名单换成 B → 200"          "$(req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" "{\"user_ids\":[$(me_id "$TB")]}")" 200
check "A 现在能看到了"            "$(req GET "/api/biographies/$BIO" "$TA")" 200
check "B 现在看不到了"            "$(req GET "/api/biographies/$BIO" "$TB")" 404
check "空数组清除 → 200"          "$(req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" '{"user_ids":[]}')" 200
check "清除后 B 又能看到"         "$(req GET "/api/biographies/$BIO" "$TB")" 200
check "重复提交同名单幂等"        "$(req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" "{\"user_ids\":[$A_ID]}" >/dev/null; req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" "{\"user_ids\":[$A_ID]}")" 200

echo
echo "--- 8. updated_at 不被改动 ---"
BEFORE=$(curl -s -m 10 "$BASE/api/biographies/$BIO" -H "authorization: Bearer $TADM" | jget .biography.updated_at)
sleep 1
req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" "{\"user_ids\":[$A_ID]}" >/dev/null
AFTER=$(curl -s -m 10 "$BASE/api/biographies/$BIO" -H "authorization: Bearer $TADM" | jget .biography.updated_at)
check "updated_at 未变" "$AFTER" "$BEFORE"

echo
echo "--- 9. 与 visibility 叠加（取或）---"
# 设为 internal：A 仍被定向隐藏
req PATCH "/api/content/biographies/$BIO/visibility" "$TADM" '{"visibility":"internal"}' >/dev/null
check "internal + 定向隐藏：A → 404"    "$(req GET "/api/biographies/$BIO" "$TA")" 404
check "internal + 定向隐藏：B → 200"    "$(req GET "/api/biographies/$BIO" "$TB")" 200
check "internal 匿名 → 404（档位生效）" "$(req GET "/api/biographies/$BIO" "")" 404
# 清除定向隐藏，A 恢复（internal 对登录用户可见）
req PATCH "/api/content/biographies/$BIO/hidden" "$TADM" '{"user_ids":[]}' >/dev/null
check "清除隐藏后 A 可见（internal 档位）" "$(req GET "/api/biographies/$BIO" "$TA")" 200

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
