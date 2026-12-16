#!/usr/bin/env bash
# ============================================================================
# scripts/verify-news-edit.sh —— 新闻编辑验收（契约 §4.2 PUT /api/news/:id）
#
# 覆盖：
#   权限  —— 匿名 401、read-only 403、本人 200、他人 403、admin 200
#   可见性 —— 对自己不可见的 → 404（不泄露存在性）
#   校验  —— time 非法 / content 空 / 超长 / visibility 非法 → 400
#   语义  —— 整条覆盖、author_id 不变、created_at 不变、快照留旧值
#   不可见 —— 已收窄为 admin_only 的新闻，非 admin 改它 → 404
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

BODY=/tmp/ne.json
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

# 从列表里取某条新闻
from_list() { # from_list <token|空> <id> <字段>
  req GET '/api/news?limit=100' "${1:-}" >/dev/null
  ID_TARGET=$2 FIELD=$3 node -e '
    let s = ""
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const o = JSON.parse(s)
        const row = (o.news || []).find((x) => x.id === Number(process.env.ID_TARGET))
        const v = row ? row[process.env.FIELD] : undefined
        console.log(v === null ? "null" : v === undefined ? "undefined" : String(v))
      } catch { console.log("") }
    })
  ' < "$BODY"
}

rev_content() { # rev_content <content_id> —— 最新一条快照的内容
  source scripts/_testenv.sh >/dev/null 2>&1
  npx wrangler d1 execute class-history --local \
    --command="SELECT content FROM revisions WHERE type='news' AND content_id=$1 ORDER BY id DESC LIMIT 1" 2>/dev/null \
    | grep -oE '"content": "[^"]*"' | head -1 | sed 's/"content": "//; s/"$//'
}

echo "=== 新闻编辑验收（契约 §4.2）==="

TAG=$$
A_USERNAME="ne-a-$TAG"
B_USERNAME="ne-b-$TAG"
signup "$A_USERNAME"; signup "$B_USERNAME"

ADMIN_USERNAME="${SEED_ADMIN_USERNAME:-admin}"
ADMIN_PASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}; ADMIN_PASS=${ADMIN_PASS:-adminpass123}
TADM=$(curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASS\"}" | jget .token)
[ -n "$TADM" ] || { echo "❌ admin 登录失败"; exit 1; }

A_ID=$(me_id "$(login "$A_USERNAME")")
B_ID=$(me_id "$(login "$B_USERNAME")")
for e in "$A_USERNAME" "$B_USERNAME"; do :; done
# 两人都提成 co-creator
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$A_ID/role" -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
curl -s -m 10 -o /dev/null -X PATCH "$BASE/api/admin/users/$B_ID/role" -H "authorization: Bearer $TADM" -H 'content-type: application/json' -d '{"role":"co-creator"}'
TA=$(login "$A_USERNAME"); TB=$(login "$B_USERNAME")

# A 发一条
check "A 发新闻 → 201" "$(req POST /api/news "$TA" '{"time":"2025-06-01T10:00:00Z","location":"教室","content":"原始内容"}')" 201
NEWS=$(jget .news.id < "$BODY")
AUTHOR=$(jget .news.author_id < "$BODY")
CREATED=$(jget .news.created_at < "$BODY")
check "author_id 是 A" "$AUTHOR" "$A_ID"

echo
echo "--- 1. 权限 ---"
check "匿名编辑 → 401"        "$(req PUT "/api/news/$NEWS" "" '{"time":"2025-06-02T10:00:00Z","content":"x"}')" 401
check "他人(B)编辑 → 403"     "$(req PUT "/api/news/$NEWS" "$TB" '{"time":"2025-06-02T10:00:00Z","content":"x"}')" 403
check "本人(A)编辑 → 200"     "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-06-02T10:00:00Z","location":"操场","content":"改过的内容"}')" 200
check "admin 编辑 → 200"      "$(req PUT "/api/news/$NEWS" "$TADM" '{"time":"2025-06-03T10:00:00Z","content":"PREV-CONTENT"}')" 200

# read-only 用户
RO_USERNAME="ne-ro-$TAG"; signup "$RO_USERNAME"
TRO=$(login "$RO_USERNAME")
check "read-only 编辑 → 403"  "$(req PUT "/api/news/$NEWS" "$TRO" '{"time":"2025-06-02T10:00:00Z","content":"x"}')" 403

echo
echo "--- 2. 入参校验 ---"
check "time 非法 → 400"       "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"not-a-date","content":"x"}')" 400
check "time 纯数字 → 400"     "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"20250601","content":"x"}')" 400
check "content 空 → 400"      "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-06-02T10:00:00Z","content":"   "}')" 400
check "content 缺失 → 400"    "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-06-02T10:00:00Z"}')" 400
LONG=$(node -e "process.stdout.write('x'.repeat(5001))")
check "content 超 5000 → 400" "$(req PUT "/api/news/$NEWS" "$TA" "{\"time\":\"2025-06-02T10:00:00Z\",\"content\":\"$LONG\"}")" 400
check "visibility 非法 → 400" "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-06-02T10:00:00Z","content":"x","visibility":"secret"}')" 400
check "不存在 id → 404"       "$(req PUT '/api/news/999999' "$TA" '{"time":"2025-06-02T10:00:00Z","content":"x"}')" 404
check "非整数 id → 404"       "$(req PUT '/api/news/abc' "$TA" '{"time":"2025-06-02T10:00:00Z","content":"x"}')" 404

echo
echo "--- 3. 语义：整条覆盖 / author_id 与 created_at 不变 ---"
req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-07-07T08:00:00Z","content":"FINAL-CONTENT"}' >/dev/null
check "内容已更新"           "$(from_list "$TADM" "$NEWS" content)" 'FINAL-CONTENT'
check "时间已更新(归一化为UTC)" "$(from_list "$TADM" "$NEWS" time)" '2025-07-07T08:00:00.000Z'
check "location 被清空(未传)"  "$(from_list "$TADM" "$NEWS" location)" "null"
check "author_id 未变"         "$(from_list "$TADM" "$NEWS" author_id)" "$A_ID"
check "created_at 未变"        "$(from_list "$TADM" "$NEWS" created_at)" "$CREATED"

echo
echo "--- 4. 快照留存旧内容 ---"
check "编辑后快照存在且为上一版" "$(rev_content "$NEWS")" "PREV-CONTENT"

echo
echo "--- 5. 对不可见内容编辑 → 404 ---"
req PATCH "/api/content/news/$NEWS/visibility" "$TADM" '{"visibility":"admin_only"}' >/dev/null
check "admin_only 新闻：A 编辑 → 404" "$(req PUT "/api/news/$NEWS" "$TA" '{"time":"2025-07-08T08:00:00Z","content":"x"}')" 404
check "admin_only 新闻：admin 仍可编辑 → 200" "$(req PUT "/api/news/$NEWS" "$TADM" '{"time":"2025-07-08T08:00:00Z","content":"ADMIN-REEDIT"}')" 200

echo
echo "=== 结果：通过 $PASS 条，失败 $FAIL 条 ==="
[ "$FAIL" -eq 0 ] || exit 1
