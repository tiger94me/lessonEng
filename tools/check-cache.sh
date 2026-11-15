#!/bin/sh
# 检查 eng.fjyy.eu.org 静态资源的边缘缓存状态
BASE="${1:-https://eng.fjyy.eu.org}"
for u in "app.min.js?v=20261115l" "scenes/h/unit3_p01.webp" "audio/unit4/afraid_%E6%9C%97%E8%AF%BB.mp3?v=20261114b"; do
  echo "--- $u"
  curl -sI "$BASE/$u" | grep -iE "cf-cache-status|cache-control|age:|content-length" | tr -d '\r'
done
echo "（重复请求第二次起应出现 cf-cache-status: HIT；规则生效后 cache-control 应为 max-age=2592000）"
