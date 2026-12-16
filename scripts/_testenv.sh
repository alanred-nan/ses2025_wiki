#!/usr/bin/env bash
# 本地验收辅助：所有 bash 调用都是新 shell，所以环境变量必须每次重设。
#   source scripts/_testenv.sh
#
# Windows 下 wrangler 会因 miniflare-email-store 的临时目录权限而报
# 「CreateDirectory: 拒绝访问」，因此把 TMPDIR/TMP/TEMP 指到项目内的 .tmp。
# 这里按脚本自身位置推导项目根，避免写死绝对路径。
set -a
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# 统一成 Windows 风格路径（wrangler/miniflare 在 Windows 下更认反斜杠）
WIN_ROOT="$(cd "$PROJECT_ROOT" && pwd -W 2>/dev/null || echo "$PROJECT_ROOT")"
export TMPDIR="$WIN_ROOT/.tmp"
export TMP="$WIN_ROOT\\.tmp"
export TEMP="$WIN_ROOT\\.tmp"
set +a
export BASE="http://127.0.0.1:8791"

mkdir -p "$PROJECT_ROOT/.tmp" 2>/dev/null || true

# 取 token：tok <username> <password>
tok() {
  curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
    -d "{\"username\":\"$1\",\"password\":\"$2\"}" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).token||'')}catch{console.log('')}})"
}
