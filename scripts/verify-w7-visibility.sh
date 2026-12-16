#!/usr/bin/env bash
# ============================================================================
# scripts/verify-w7-visibility.sh —— 内容可见性调整验收（契约 §4.7）
#
# 覆盖：
#   权限   —— 匿名 401、read-only 403、co-creator 403、admin 200
#   安全   —— 非法 type 一律 404（不泄露白名单形状）、注入式 type 被挡
#   校验   —— 非法 visibility 400、缺失 400
#   语义   —— 目标不存在 404、非整数 id 404、幂等、不碰 updated_at
#   效果   —— 收窄后匿名/普通用户读不到（404），admin 仍可读；
#             放宽回来又可见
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

BODY=/tmp/w7vis.json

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

echo "=== W7 内容可见性验收（契约 §4.7）==="

TAG=$$
RO_USERNAME="vis-ro-$TAG"
CO_USERNAME="vis-co-$TAG"
signup "$RO_USERNAME" >/dev/null
signup "$CO_USERNAME" >/dev/null

ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}
ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
if [ -z "$TADM" ]; then
  echo "❌ admin 登录失败，请确认种子账号（npm run db:seed-admin）"
  exit 1
fi

TRO=$(login "$RO_USERNAME")
CO_ID=$(me_id "$(login "$CO_USERNAME")")
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$CO_ID/role" \
  -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TCO=$(login "$CO_USERNAME")

# 造三种内容各一条（都用 admin 身份，避免归属干扰）
req POST /api/news "$TADM" '{"time":"2025-03-03T10:00:00Z","content":"可见性验收-新闻"}' >/dev/null
NEWS_ID=$(jget .news.id < "$BODY")
req POST /api/biographies "$TADM" '{"title":"可见性验收-纪传","content":"正文"}' >/dev/null
BIO_ID=$(jget .biography.id < "$BODY")
req POST /api/events "$TADM" '{"title":"可见性验收-编年","content":"正文"}' >/dev/null
EVT_ID=$(jget .event.id < "$BODY")

echo
echo "--- 1. 权限 ---"
check "匿名改可见性 → 401"        "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "" '{"visibility":"internal"}')" 401
check "read-only 改 → 403"        "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TRO" '{"visibility":"internal"}')" 403
check "co-creator 改 → 403"       "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TCO" '{"visibility":"internal"}')" 403
check "admin 改 news → 200"       "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TADM" '{"visibility":"internal"}')" 200
check "响应键名为 news"           "$(jget .news.visibility < "$BODY")" internal
check "admin 改 biographies → 200" "$(req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"internal"}')" 200
check "响应键名为 biography(单数)" "$(jget .biography.id < "$BODY")" "$BIO_ID"
check "admin 改 events → 200"     "$(req PATCH "/api/content/events/$EVT_ID/visibility" "$TADM" '{"visibility":"internal"}')" 200
check "响应键名为 event(单数)"     "$(jget .event.id < "$BODY")" "$EVT_ID"

echo
echo "--- 2. 安全：type 白名单（最关键）---"
check "type=users → 404"          "$(req PATCH '/api/content/users/1/visibility' "$TADM" '{"visibility":"public"}')" 404
check "type=posts → 404"          "$(req PATCH '/api/content/posts/1/visibility' "$TADM" '{"visibility":"public"}')" 404
check "type=feedbacks → 404"      "$(req PATCH '/api/content/feedbacks/1/visibility' "$TADM" '{"visibility":"public"}')" 404
check "type 注入式串 → 404"       "$(req PATCH '/api/content/news;DROP%20TABLE%20users/1/visibility' "$TADM" '{"visibility":"public"}')" 404
check "type 大写 News → 404"      "$(req PATCH "/api/content/News/$NEWS_ID/visibility" "$TADM" '{"visibility":"public"}')" 404
check "type 空 → 404"             "$(req PATCH '/api/content//1/visibility' "$TADM" '{"visibility":"public"}')" 404

echo
echo "--- 3. 入参与目标校验 ---"
check "visibility 非法 → 400"     "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TADM" '{"visibility":"secret"}')" 400
check "visibility 缺失 → 400"     "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TADM" '{}')" 400
check "visibility 非字符串 → 400" "$(req PATCH "/api/content/news/$NEWS_ID/visibility" "$TADM" '{"visibility":1}')" 400
check "不存在 id → 404"           "$(req PATCH '/api/content/news/999999/visibility' "$TADM" '{"visibility":"public"}')" 404
check "非整数 id → 404"           "$(req PATCH '/api/content/news/abc/visibility' "$TADM" '{"visibility":"public"}')" 404
check "负数 id → 404"             "$(req PATCH '/api/content/news/-5/visibility' "$TADM" '{"visibility":"public"}')" 404

echo
echo "--- 4. 语义：幂等 + 不碰 updated_at ---"
BEFORE_UPDATED=$(curl -s -m 10 "$BASE/api/biographies/$BIO_ID" -H "authorization: Bearer $TADM" | jget .biography.updated_at)
sleep 1
check "重复设为同值仍 200"         "$(req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"internal"}')" 200
check "重复设置后值不变"           "$(jget .biography.visibility < "$BODY")" internal
AFTER_UPDATED=$(jget .biography.updated_at < "$BODY")
check "updated_at 未被改动"        "$AFTER_UPDATED" "$BEFORE_UPDATED"

echo
echo "--- 5. 效果：收窄后确实读不到 ---"
# 注意：新闻**没有单条详情端点**（契约 §4.2 只有列表），所以新闻的可见性
# 只能靠列表验证。用详情 URL 测会永远得到 404（端点不存在），是假阳性。
# Wiki 栏目（biographies / events）确有详情端点，那才是真正需要验的绕过面。

news_visible_to() { # news_visible_to <token或空> -> yes/no/err
  local t=${1:-}
  req GET '/api/news?limit=100' "$t" >/dev/null
  NEWS_TARGET="$NEWS_ID" node -e '
    let s = ""
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const o = JSON.parse(s)
        const target = Number(process.env.NEWS_TARGET)
        console.log(o.news.some((n) => n.id === target) ? "yes" : "no")
      } catch {
        console.log("err")
      }
    })
  ' < "$BODY"
}

check "匿名列表看不到 internal 新闻"     "$(news_visible_to "")" no
# 契约 §1.2：登录非 admin 可见 public + internal，所以 read-only / co-creator
# **应该看得到** internal。这里真正只该拦住的是匿名。
check "read-only 列表看得到 internal 新闻" "$(news_visible_to "$TRO")" yes
check "co-creator 列表看得到 internal 新闻" "$(news_visible_to "$TCO")" yes
check "admin 列表看得到 internal 新闻"    "$(news_visible_to "$TADM")" yes

check "匿名读 internal 纪传详情 → 404"   "$(req GET "/api/biographies/$BIO_ID" "")" 404
check "co-creator 读 internal 纪传详情 → 200" "$(req GET "/api/biographies/$BIO_ID" "$TCO")" 200
check "匿名读 internal 编年详情 → 404"   "$(req GET "/api/events/$EVT_ID" "")" 404
check "read-only 读 internal 编年详情 → 200" "$(req GET "/api/events/$EVT_ID" "$TRO")" 200
check "admin 读 internal 编年详情 → 200" "$(req GET "/api/events/$EVT_ID" "$TADM")" 200

# admin_only 才是连登录用户都看不到的那一档，这里补上对照
req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"admin_only"}' >/dev/null
check "admin_only 纪传：匿名 → 404"      "$(req GET "/api/biographies/$BIO_ID" "")" 404
check "admin_only 纪传：co-creator → 404" "$(req GET "/api/biographies/$BIO_ID" "$TCO")" 404
check "admin_only 纪传：admin → 200"      "$(req GET "/api/biographies/$BIO_ID" "$TADM")" 200
req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"internal"}' >/dev/null

# 反向对照：public 内容的详情必须真的 200，否则上面的 404 没有区分度
req POST /api/biographies "$TADM" '{"title":"对照组-public 纪传","content":"正文","visibility":"public"}' >/dev/null
CTRL_ID=$(jget .biography.id < "$BODY")
check "对照组：匿名读 public 纪传详情 → 200" "$(req GET "/api/biographies/$CTRL_ID" "")" 200

echo
echo "--- 6. 收窄到 admin_only 后连登录用户也看不到 ---"
check "admin 设为 admin_only → 200"  "$(req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"admin_only"}')" 200
check "read-only 读 admin_only → 404" "$(req GET "/api/biographies/$BIO_ID" "$TRO")" 404
check "co-creator 读 admin_only → 404" "$(req GET "/api/biographies/$BIO_ID" "$TCO")" 404

echo
echo "--- 7. 放宽回 public 后重新可见 ---"
check "admin 设为 public → 200"      "$(req PATCH "/api/content/biographies/$BIO_ID/visibility" "$TADM" '{"visibility":"public"}')" 200
check "匿名读 public 纪传 → 200"     "$(req GET "/api/biographies/$BIO_ID" "")" 200

echo
echo "--- 8. 列表 total 口径跟着可见性变 ---"
# 第 5 节已验过新闻列表；这里验编年，避免同一个断言写两遍还以为覆盖了两种
req GET '/api/events?limit=100' "$TADM" >/dev/null
ADMIN_TOTAL=$(jget .total < "$BODY")
req GET '/api/events?limit=100' "" >/dev/null
GUEST_TOTAL=$(jget .total < "$BODY")
check "admin 的 events total 大于匿名" "$([ "$ADMIN_TOTAL" -gt "$GUEST_TOTAL" ] && echo yes)" yes

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
