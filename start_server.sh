#!/bin/sh
# 用 gzip + 多线程 + 协商缓存 启动本地服务（替代 python3 -m http.server）
cd "$(dirname "$0")" || exit 1
for P in 8000 8080; do
  nohup python3 serve.py "$P" 0.0.0.0 >/tmp/serve_$P.log 2>&1 &
  echo "started serve.py on :$P"
done
