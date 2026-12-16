#!/usr/bin/env bash
# W3 验收：news_events 真表越权 + 校验用例（契约 §4.2 / §11）
# 用法：bash scripts/verify-w3-news.sh
source "$(dirname "$0")/_testenv.sh"

PASS=0; FAIL=0
# check <描述> <期望状态码> <实际状态码> [附加说明]
check() {
  local desc="$1" want="$2" got="$3" extra="${4:-}"
  if [ "$want" = "$got" ]; then
    PASS=$((PASS+1)); printf '  ✅ %-58s %s %s\n' "$desc" "$got" "$extra"
  else
    FAIL=$((FAIL+1)); printf '  ❌ %-58s want=%s got=%s %s\n' "$desc" "$want" "$got" "$extra"
  fi
}
# code <method> <path> [token] [json-body] -> prints "HTTPSTATUS BODY"
req() {
  local method="$1" path="$2" token="${3:-}" body="${4:-}"
  local args=(-s -m 10 -o /dev/null -w '%{http_code}' -X "$method" "$BASE$path")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  [ -n "$body" ] && args+=(-H 'content-type: application/json' -d "$body")
  curl "${args[@]}"
}
body() {
  local method="$1" path="$2" token="${3:-}" data="${4:-}"
  local args=(-s -m 10 -X "$method" "$BASE$path")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  [ -n "$data" ] && args+=(-H 'content-type: application/json' -d "$data")
  curl "${args[@]}"
}

echo "== 准备账号 =="
STAMP=$(date +%s)
RO_USERNAME="ro-$STAMP"; CC_USERNAME="cc-$STAMP"
curl -s -o /dev/null -X POST "$BASE/api/signup" -H 'content-type: application/json' -d "{\"username\":\"$RO_USERNAME\",\"password\":\"password123\"}"
curl -s -o /dev/null -X POST "$BASE/api/signup" -H 'content-type: application/json' -d "{\"username\":\"$CC_USERNAME\",\"password\":\"password123\"}"

# 统一从环境变量取种子 admin，与其它脚本保持一致
AUSERNAME="${SEED_ADMIN_USERNAME:-admin}"
APASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
AUSERNAME=${AUSERNAME:-admin}; APASS=${APASS:-adminpass123}
ADMIN_TOK=$(tok "$AUSERNAME" "$APASS")
RO_TOK=$(tok "$RO_USERNAME" password123)
CC_TOK=$(tok "$CC_USERNAME" password123)

# 把 cc 提升为 co-creator（走真正的管理端点，顺带验证 W2 端点仍可用）
CC_ID=$(body GET /api/me "$CC_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).user.id))")
PATCH_CODE=$(req PATCH "/api/admin/users/$CC_ID/role" "$ADMIN_TOK" '{"role":"co-creator"}')
check "admin 提升 cc 为 co-creator" 200 "$PATCH_CODE"
CC_TOK=$(tok "$CC_USERNAME" password123)  # 重新登录，拿新角色
echo "  ro.id / cc.id 就绪"

echo
echo "== 1. 写权限 =="
C=$(req POST /api/news "" '{"time":"2025-01-01T00:00:00Z","content":"anon"}')
check "未登录发新闻 → 401" 401 "$C"

C=$(req POST /api/news "$RO_TOK" '{"time":"2025-01-01T00:00:00Z","content":"read-only 尝试"}')
check "read-only 发新闻 → 403" 403 "$C"

C=$(req POST /api/news "$CC_TOK" '{"time":"2025-01-01T00:00:00Z","location":"教室","content":"co-creator 发布 public 新闻"}')
check "co-creator 发 public → 201" 201 "$C"

C=$(req POST /api/news "$CC_TOK" '{"time":"2025-02-01T12:00:00+08:00","location":"","content":"internal 新闻","visibility":"internal"}')
check "co-creator 发 internal → 201" 201 "$C"

C=$(req POST /api/news "$ADMIN_TOK" '{"time":"2025-03-01T00:00:00Z","content":"admin_only 新闻","visibility":"admin_only"}')
check "admin 发 admin_only → 201" 201 "$C"

C=$(req POST /api/news "$ADMIN_TOK" '{"time":"2025-03-02T00:00:00Z","content":"admin 发 public"}')
check "admin 发 public → 201" 201 "$C"

echo
echo "== 2. author_id 伪造（最关键的越权点）=="
RESP=$(body POST /api/news "$CC_TOK" '{"time":"2025-04-01T00:00:00Z","content":"伪造 author_id","author_id":1}')
FAKE_ID=$(echo "$RESP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).news.author_id))")
check "请求体 author_id=1 被忽略（应为 cc.id=$CC_ID）" "$CC_ID" "$FAKE_ID"

echo
echo "== 3. 可见性过滤（SQL 层）=="
ANON=$(body GET '/api/news?limit=100')
ANON_TOTAL=$(echo "$ANON" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
ANON_VIS=$(echo "$ANON" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log([...new Set(JSON.parse(s).news.map(n=>n.visibility))].sort().join(',')))")
check "未登录只看到 public" "public" "$ANON_VIS" "(total=$ANON_TOTAL)"

RO_VIS=$(body GET '/api/news?limit=100' "$RO_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log([...new Set(JSON.parse(s).news.map(n=>n.visibility))].sort().join(',')))")
check "read-only 看不到 admin_only" "internal,public" "$RO_VIS"

CC_VIS=$(body GET '/api/news?limit=100' "$CC_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log([...new Set(JSON.parse(s).news.map(n=>n.visibility))].sort().join(',')))")
check "co-creator 看不到 admin_only" "internal,public" "$CC_VIS"

# 注意：库里新闻可能超过一页（MAX_LIMIT=100），第一页不一定含 admin_only。
# 因此用 total 判断「admin 不过滤」——admin 的 total 应大于匿名/普通用户的。
ADMIN_TOTAL=$(body GET '/api/news?limit=1' "$ADMIN_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
ANON_TOTAL=$(body GET '/api/news?limit=1' "" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
check "admin 的 total 大于匿名（不过滤）" "yes" "$([ "${ADMIN_TOTAL:-0}" -gt "${ANON_TOTAL:-0}" ] && echo yes || echo no)"

# 响应里绝不能出现 admin_only 内容（不是前端隐藏，而是根本没发出去）
LEAK=$(echo "$ANON" | grep -c 'admin_only 新闻')
check "未登录响应中不含 admin_only 正文" 0 "$LEAK"

echo
echo "== 4. 入参校验 =="
C=$(req POST /api/news "$CC_TOK" '{"time":"not-a-date","content":"x"}')
check "非法 time → 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" '{"time":"12345","content":"x"}')
check "纯数字 time（会被 Date 误解析）→ 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" '{"time":"2025-01-01T00:00:00Z"}')
check "缺 content → 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" '{"time":"2025-01-01T00:00:00Z","content":"   "}')
check "content 全空白 → 400" 400 "$C"
LONG=$(node -e "console.log('a'.repeat(5001))")
C=$(req POST /api/news "$CC_TOK" "{\"time\":\"2025-01-01T00:00:00Z\",\"content\":\"$LONG\"}")
check "content 5001 字符 → 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" '{"time":"2025-01-01T00:00:00Z","content":"x","visibility":"secret"}')
check "非法 visibility → 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" 'not json')
check "非 JSON body → 400" 400 "$C"
C=$(req POST /api/news "$CC_TOK" '[1,2,3]')
check "数组 body → 400" 400 "$C"

echo
echo "== 5. 分页 =="
C=$(req GET '/api/news?limit=abc')
check "limit=abc → 400" 400 "$C"
N=$(body GET '/api/news?limit=2' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).news.length))")
check "limit=2 返回 2 条" 2 "$N"
T=$(body GET '/api/news?limit=2&offset=0' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
N2=$(body GET "/api/news?limit=2&offset=$T" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).news.length))")
check "offset 越过 total 返回空列表" 0 "$N2" "(total=$T)"

echo
echo "== 6. 时间归一化 =="
RESP=$(body POST /api/news "$CC_TOK" '{"time":"2025-05-01T08:00:00+08:00","content":"带时区的时间"}')
NORM=$(echo "$RESP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).news.time))")
check "+08:00 归一化为 UTC ISO" "2025-05-01T00:00:00.000Z" "$NORM"

echo
echo "== 7. 降权后旧 token 立即失去可见性（以 D1 为准，非 JWT 快照）=="
STAMP2=$(date +%s%N); A2="a2-$STAMP2"
curl -s -o /dev/null -X POST "$BASE/api/signup" -H 'content-type: application/json' -d "{\"username\":\"$A2\",\"password\":\"password123\"}"
A2_TOK=$(tok "$A2" password123)
A2_ID=$(body GET /api/me "$A2_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).user.id))")
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$A2_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"admin"}'
A2_TOK=$(tok "$A2" password123)
# 数据量可能超过一页，第一页未必含 admin_only → 改用 total 判断
# 与「同一时刻另一个 admin 的 total」对比，而不是与第 3 节的历史值比
A2_TOTAL=$(body GET '/api/news?limit=1' "$A2_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
NOW_ADMIN_TOTAL=$(body GET '/api/news?limit=1' "$ADMIN_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).total))")
check "新 admin 与老 admin 的 total 一致（都不过滤）" "$NOW_ADMIN_TOTAL" "$A2_TOTAL"
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$A2_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"co-creator"}'
# W8 起 token_version 生效：降权后**旧 token 直接作废**（401），不再走 403。
# 因此这条先记录旧 token 的失效，再用重新登录后的 token 验证「可见性按库中角色收窄」。
C_OLD=$(req GET /api/admin/users "$A2_TOK")
check "降权后旧 token 已被作废 → 401（W8 token_version）" 401 "$C_OLD"
A2_TOK=$(tok "$A2" password123)   # 重新登录，拿与新角色一致的 token
AFTER=$(body GET '/api/news?limit=100' "$A2_TOK" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log([...new Set(JSON.parse(s).news.map(n=>n.visibility))].sort().join(',')))")
check "降权后（新 token）看不到 admin_only，可见性以库为准" "internal,public" "$AFTER"
C=$(req GET /api/admin/users "$A2_TOK")
check "降权后（新 token）访问 /api/admin/* → 403" 403 "$C"

echo
echo "== 结果 =="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
