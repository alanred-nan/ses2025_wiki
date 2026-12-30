#!/usr/bin/env bash
# ============================================================================
# scripts/verify-all.sh —— 全量回归（一条命令跑完所有验收）
#
# 前置：dev 已在 8791 跑着
#   npx wrangler dev --port 8791
#
# 注意：本脚本会新建大量测试账号与内容（可重复运行，不影响既有数据），
#       但**不会**改动 admin 等种子账号的角色。
# ============================================================================

set -u
source scripts/_testenv.sh >/dev/null 2>&1

TOTAL_PASS=0
TOTAL_FAIL=0
FAILED_SUITES=""

run_suite() { # run_suite <显示名> <命令...>
  local name="$1"; shift
  printf '\n──── %s ────\n' "$name"
  local out
  out=$("$@" 2>&1)
  local line
  # 三种输出格式都要认：
  #   "=== 结果：通过 45 条，失败 0 条 ==="   （sh 套件）
  #   "PASS=29 FAIL=0"                      （早期 sh 套件）
  #   "=== 通过 15，失败 0 ==="              （node 套件）
  # 三种结果格式：
  #   "=== 结果：通过 45 条，失败 0 条 ==="   （sh 套件）
  #   "PASS=29 FAIL=0"                       （早期 sh 套件）
  #   "=== 通过 15，失败 0 ==="               （node 套件）
  #   "结果：85 条通过，0 条失败"              （node 套件另一种措辞）
  line=$(echo "$out" | grep -oE '(通过 [0-9]+( 条)?，失败 [0-9]+( 条)?|[0-9]+ 条通过，[0-9]+ 条失败|通过 [0-9]+ / 失败 [0-9]+|PASS=[0-9]+ FAIL=[0-9]+)' | tail -1)
  if [ -z "$line" ]; then
    echo "  ⚠️  未解析到结果，原样输出尾部："
    echo "$out" | tail -5
    FAILED_SUITES="$FAILED_SUITES $name(未知)"
    TOTAL_FAIL=$((TOTAL_FAIL + 1))
    return
  fi

  local p f
  # 兼容 "85 条通过" / "通过 85 条" / "PASS=85" 三种写法
  p=$(echo "$line" | grep -oE '([0-9]+ 条通过|通过 [0-9]+( 条)?|PASS=[0-9]+)' | grep -oE '[0-9]+' | head -1)
  f=$(echo "$line" | grep -oE '([0-9]+ 条失败|失败 [0-9]+( 条)?|FAIL=[0-9]+)' | grep -oE '[0-9]+' | head -1)
  echo "$out" | grep -E '❌' || true
  printf '  %s\n' "$line"

  TOTAL_PASS=$((TOTAL_PASS + p))
  TOTAL_FAIL=$((TOTAL_FAIL + f))
  [ "$f" -eq 0 ] || FAILED_SUITES="$FAILED_SUITES $name"
}

run_suite "schema 与 migrations 一致性" bash scripts/verify-schema-sync.sh
run_suite "W8 快照 + token_version" bash scripts/verify-w8-snapshot-token.sh
run_suite "内容定向隐藏"            bash scripts/verify-hidden-users.sh
run_suite "admin 发帖不限"           bash scripts/verify-admin-quota.sh
run_suite "讨论区发布区渲染"         node scripts/verify-quota-ui.mjs
run_suite "新闻编辑"                 bash scripts/verify-news-edit.sh
run_suite "预览样式"                 node scripts/verify-preview-style.mjs
run_suite "昵称与作者字段"           bash scripts/verify-nickname.sh
run_suite "用户名登录 + 时间词条"     node scripts/verify-username-time-label.mjs
run_suite "前端页面冒烟"             node scripts/verify-frontend-pages.mjs
run_suite "W7 反馈"                 bash scripts/verify-w7-feedback.sh
run_suite "W7 内容可见性"           bash scripts/verify-w7-visibility.sh
run_suite "W3 新闻"                 bash scripts/verify-w3-news.sh
run_suite "W4 Wiki"                 bash scripts/verify-w4-wiki.sh
run_suite "W6 定向隐藏"             bash scripts/verify-w6-targeted-hide.sh
run_suite "W6 删除"                 bash scripts/verify-w6-delete.sh
run_suite "XSS 用例集"              node scripts/verify-xss.mjs
run_suite "按钮可交互性(V1.1)"       node scripts/verify-button-interactivity.mjs
run_suite "D1 参数上限(V1.1)"       bash scripts/verify-d1-param-limit.sh

printf '\n════════ 总计：通过 %s，失败 %s ════════\n' "$TOTAL_PASS" "$TOTAL_FAIL"
if [ -n "$FAILED_SUITES" ]; then
  printf '失败套件:%s\n' "$FAILED_SUITES"
  exit 1
fi
