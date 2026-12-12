#!/usr/bin/env bash
# W4 验收：biographies / events 真表越权 + 详情接口绕过检查（契约 §4.3 / §12）
# 用法：bash scripts/verify-w4-wiki.sh
source "$(dirname "$0")/_testenv.sh"

PASS=0; FAIL=0
REPO_TMP="$(cd "$(dirname "$0")/.." && pwd)/.tmp"
mkdir -p "$REPO_TMP"
check() {
  local desc="$1" want="$2" got="$3" extra="${4:-}"
  if [ "$want" = "$got" ]; then
    PASS=$((PASS+1)); printf '  ✅ %-56s %s %s\n' "$desc" "$got" "$extra"
  else
    FAIL=$((FAIL+1)); printf '  ❌ %-56s want=%s got=%s %s\n' "$desc" "$want" "$got" "$extra"
  fi
}
code() {
  local method="$1" path="$2" token="${3:-}" data="${4:-}"
  local args=(-s -m 10 -o /dev/null -w '%{http_code}' -X "$method" "$BASE$path")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  if [ -n "$data" ]; then
    args+=(-H 'content-type: application/json')
    if [ "${data:0:1}" = "@" ]; then args+=(--data-binary "@${data:1}")
    else args+=(-d "$data"); fi
  fi
  curl "${args[@]}"
}
body() {
  local method="$1" path="$2" token="${3:-}" data="${4:-}"
  local args=(-s -m 10 -X "$method" "$BASE$path")
  [ -n "$token" ] && args+=(-H "authorization: Bearer $token")
  if [ -n "$data" ]; then
    args+=(-H 'content-type: application/json')
    # 以 @ 开头 = 从文件读（避免中文经 shell 参数被编码破坏）
    if [ "${data:0:1}" = "@" ]; then args+=(--data-binary "@${data:1}")
    else args+=(-d "$data"); fi
  fi
  curl "${args[@]}"
}

# 带中文的 body 一律先写文件再发：Git Bash 下 -d '中文字面量' 会被转成非 UTF-8
write_body() { printf '%s' "$1" > "$REPO_TMP/w4-body.json"; echo "@$REPO_TMP/w4-body.json"; }
jget() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);console.log($1)}catch{console.log('')}})"; }

echo "== 准备账号 =="
STAMP=$(date +%s%N)
# 统一从环境变量取种子 admin，与其它脚本保持一致
AEMAIL="${SEED_ADMIN_EMAIL:-admin@test.local}"
APASS="${SEED_ADMIN_PASSWORD:-adminpass123}"
AEMAIL=${AEMAIL:-admin@test.local}; APASS=${APASS:-adminpass123}
ADMIN_TOK=$(tok "$AEMAIL" "$APASS")
CC1="cc1-$STAMP@t.com"; CC2="cc2-$STAMP@t.com"; RO="ro-$STAMP@t.com"
for e in "$CC1" "$CC2" "$RO"; do
  curl -s -o /dev/null -X POST "$BASE/api/signup" -H 'content-type: application/json' -d "{\"email\":\"$e\",\"password\":\"password123\"}"
done
CC1_ID=$(body GET /api/me "$(tok "$CC1" password123)" | jget 'o.user.id')
CC2_ID=$(body GET /api/me "$(tok "$CC2" password123)" | jget 'o.user.id')
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$CC1_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"co-creator"}'
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$CC2_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"co-creator"}'
CC1_TOK=$(tok "$CC1" password123)
CC2_TOK=$(tok "$CC2" password123)
RO_TOK=$(tok "$RO" password123)
echo "  cc1=$CC1_ID cc2=$CC2_ID"

echo
echo "== 1. 写权限（POST）=="
C=$(code POST /api/biographies "" '{"title":"t","content":"x"}')
check "未登录建纪传 → 401" 401 "$C"
C=$(code POST /api/biographies "$RO_TOK" '{"title":"t","content":"x"}')
check "read-only 建纪传 → 403" 403 "$C"
C=$(code POST /api/biographies "$CC1_TOK" '{"title":"张三","content":"# 张三\n\n我们班的同学。","visibility":"public"}')
check "co-creator 建 public 纪传 → 201" 201 "$C"
C=$(code POST /api/events "$CC1_TOK" '{"title":"运动会","content":"## 运动会\n\n拿了第一。","visibility":"public"}')
check "co-creator 建 public 编年 → 201" 201 "$C"

echo
echo "== 2. author_id 伪造 =="
RESP=$(body POST /api/biographies "$CC1_TOK" '{"title":"伪造","content":"x","author_id":1}')
FAKE=$(echo "$RESP" | jget 'o.biography.author_id')
check "请求体 author_id=1 被忽略（应为 cc1=$CC1_ID）" "$CC1_ID" "$FAKE"

echo
echo "== 3. 新建 co-creator 的 internal / admin_only =="
R_INTERNAL=$(body POST /api/biographies "$CC1_TOK" "$(write_body '{"title":"内部纪传","content":"internal body","visibility":"internal"}')")
B_INTERNAL=$(echo "$R_INTERNAL" | jget 'o.biography.id')
R_ADMIN=$(body POST /api/biographies "$ADMIN_TOK" "$(write_body '{"title":"绝密纪传","content":"admin only body","visibility":"admin_only"}')")
B_ADMIN=$(echo "$R_ADMIN" | jget 'o.biography.id')
check "co-creator 建 internal → 201" 201 "$(code POST /api/biographies "$CC1_TOK" '{"title":"内2","content":"x","visibility":"internal"}')"
check "admin 建 admin_only → 201" 201 "$(code POST /api/biographies "$ADMIN_TOK" '{"title":"密2","content":"x","visibility":"admin_only"}')"
echo "  internal id=$B_INTERNAL  admin_only id=$B_ADMIN"

echo
echo "== 4. 详情接口绕过（最关键）=="
C=$(code GET "/api/biographies/$B_ADMIN")
check "未登录读 admin_only 详情 → 404" 404 "$C"
C=$(code GET "/api/biographies/$B_ADMIN" "$RO_TOK")
check "read-only 读 admin_only 详情 → 404" 404 "$C"
C=$(code GET "/api/biographies/$B_ADMIN" "$CC1_TOK")
check "co-creator 读 admin_only 详情 → 404" 404 "$C"
C=$(code GET "/api/biographies/$B_ADMIN" "$ADMIN_TOK")
check "admin 读 admin_only 详情 → 200" 200 "$C"
C=$(code GET "/api/biographies/$B_INTERNAL")
check "未登录读 internal 详情 → 404" 404 "$C"
C=$(code GET "/api/biographies/$B_INTERNAL" "$RO_TOK")
check "read-only 读 internal 详情 → 200" 200 "$C"

echo
echo "== 5. 列表可见性 =="
ANON_VIS=$(body GET '/api/biographies?limit=100' | jget '[...new Set(o.biographies.map(b=>b.visibility))].sort().join(",")')
check "未登录列表只有 public" "public" "$ANON_VIS"
RO_VIS=$(body GET '/api/biographies?limit=100' "$RO_TOK" | jget '[...new Set(o.biographies.map(b=>o.biographies.length&&b.visibility))].sort().join(",")')
check "read-only 列表无 admin_only" "internal,public" "$RO_VIS"
AD_VIS=$(body GET '/api/biographies?limit=100' "$ADMIN_TOK" | jget '[...new Set(o.biographies.map(b=>b.visibility))].sort().join(",")')
check "admin 列表含 admin_only" "admin_only,internal,public" "$AD_VIS"

echo
echo "== 6. 列表与详情的可见性口径一致（无矛盾）=="
MISMATCH=$(node -e '
(async () => {
  const base = process.env.BASE
  const anon = await (await fetch(base + "/api/biographies?limit=100")).json()
  let bad = 0
  for (const d of anon.biographies) {
    const r = await fetch(base + "/api/biographies/" + d.id)
    if (r.status !== 200) bad++
    if (d.visibility !== "public") bad++
  }
  console.log(bad)
})()
')
check "未登录列表里每条都能匿名打开、且都是 public" 0 "$MISMATCH"

echo
echo "== 7. 归属校验（PUT）=="
C=$(code PUT "/api/biographies/$B_INTERNAL" "$CC2_TOK" '{"title":"劫持","content":"hacked"}')
check "cc2 改 cc1 的 internal → 403" 403 "$C"
C=$(code PUT "/api/biographies/$B_INTERNAL" "$RO_TOK" '{"title":"x","content":"y"}')
check "read-only 改文 → 403" 403 "$C"
C=$(code PUT "/api/biographies/$B_INTERNAL" "" '{"title":"x","content":"y"}')
check "未登录改文 → 401" 401 "$C"
C=$(code PUT "/api/biographies/$B_INTERNAL" "$ADMIN_TOK" '{"title":"管理员改的","content":"by admin"}')
check "admin 改他人文 → 200" 200 "$C"

# 原主人仍可改自己的；且改完 updated_at 变化
R=$(body PUT "/api/biographies/$B_INTERNAL" "$CC1_TOK" "$(write_body '{"title":"我自己改的","content":"self edit"}')")
NEWTITLE=$(echo "$R" | jget 'o.biography.title')
NEWTIME=$(echo "$R" | jget 'o.biography.updated_at')
check "本人改自己的文 → 200" 200 "$(code PUT "/api/biographies/$B_INTERNAL" "$CC1_TOK" '{"title":"再来","content":"x"}')"
check "PUT 后 title 已覆盖（中文保真）" "我自己改的" "$NEWTITLE"
echo "  updated_at=$NEWTIME"

echo
echo "== 8. 越权提权：非 admin 把内容设成 admin_only =="
C=$(code PUT "/api/biographies/$B_INTERNAL" "$CC1_TOK" '{"title":"t","content":"c","visibility":"admin_only"}')
check "co-creator 设为 admin_only → 403" 403 "$C"
C=$(code PUT "/api/biographies/$B_INTERNAL" "$ADMIN_TOK" '{"title":"t","content":"c","visibility":"admin_only"}')
check "admin 设为 admin_only → 200" 200 "$C"

echo
echo "== 9. 入参校验 =="
C=$(code POST /api/biographies "$CC1_TOK" '{"content":"x"}')
check "缺 title → 400" 400 "$C"
C=$(code POST /api/biographies "$CC1_TOK" '{"title":"   ","content":"x"}')
check "title 全空白 → 400" 400 "$C"
LONGTITLE=$(node -e "console.log('a'.repeat(201))")
C=$(code POST /api/biographies "$CC1_TOK" "{\"title\":\"$LONGTITLE\",\"content\":\"x\"}")
check "title 201 字符 → 400" 400 "$C"
C=$(code POST /api/biographies "$CC1_TOK" '{"title":"t","content":"x","visibility":"secret"}')
check "非法 visibility → 400" 400 "$C"
C=$(code POST /api/biographies "$CC1_TOK" 'not json')
check "非 JSON → 400" 400 "$C"
C=$(code GET '/api/biographies?limit=abc')
check "limit=abc → 400" 400 "$C"
C=$(code GET '/api/biographies/abc')
check "非法 id（非数字）→ 404" 404 "$C"
C=$(code GET '/api/biographies/999999999')
check "不存在的 id → 404" 404 "$C"

echo
echo "== 10. 降权后旧 token 立即失去可见性 =="
D2="d2-$STAMP@t.com"
curl -s -o /dev/null -X POST "$BASE/api/signup" -H 'content-type: application/json' -d "{\"email\":\"$D2\",\"password\":\"password123\"}"
D2_ID=$(body GET /api/me "$(tok "$D2" password123)" | jget 'o.user.id')
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$D2_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"admin"}'
D2_TOK=$(tok "$D2" password123)
BEFORE=$(code GET "/api/biographies/$B_ADMIN" "$D2_TOK")
curl -s -o /dev/null -X PATCH "$BASE/api/admin/users/$D2_ID/role" -H "authorization: Bearer $ADMIN_TOK" -H 'content-type: application/json' -d '{"role":"co-creator"}'
AFTER=$(code GET "/api/biographies/$B_ADMIN" "$D2_TOK")
check "降权前读 admin_only 详情 → 200" 200 "$BEFORE"
check "降权后同一旧 token 读 → 404" 404 "$AFTER"

echo
echo "== 结果 =="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
