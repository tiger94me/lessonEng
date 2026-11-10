#!/bin/sh
# 把源 JS 压缩成 *.min.js（index.html 引用的是 min 版）。
# 改动 app.js / data.js / units.js / audio/manifest.js 之后必须重跑：sh build-min.sh
set -e
cd "$(dirname "$0")"
for f in audio/manifest.js data.js units.js app.js; do
  out="${f%.js}.min.js"
  terser "$f" --compress passes=2 --mangle -o "$out"
  printf "%-22s %8d -> %8d bytes\n" "$f" "$(wc -c < "$f")" "$(wc -c < "$out")"
done
