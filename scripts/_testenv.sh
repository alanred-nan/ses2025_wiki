#!/usr/bin/env bash
# 本地验收辅助：所有 bash 调用都是新 shell，所以环境变量必须每次重设。
#   source scripts/_testenv.sh
export TMPDIR="D:/workspace/repo/.tmp"
export TMP="D:\\workspace\\repo\\.tmp"
export TEMP="D:\\workspace\\repo\\.tmp"
export BASE="http://127.0.0.1:8791"

# 取 token：tok <email> <password>
tok() {
  curl -s -m 10 -X POST "$BASE/api/login" -H 'content-type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).token||'')}catch{console.log('')}})"
}
