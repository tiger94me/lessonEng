#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
零依赖静态服务器（gzip + 多线程 + 缓存头），用于本地跑「课文随身学」。
用法：
    python3 serve.py            # 默认 8080 端口，绑定 0.0.0.0
    python3 serve.py 8000       # 指定端口
    python3 serve.py 8080 127.0.0.1

相比 `python3 -m http.server` 的改进：
1) 多线程：并发请求不再排队（图片/脚本可并行下载，preload 才有意义）
2) 文本资源 gzip 压缩：JS/HTML/CSS/JSON/SVG 传输量通常降到 1/3 左右
3) 缓存头：带 ?v= 的静态资源长缓存（一年 immutable），HTML 每次校验
4) 支持 Range（音频拖动）、HEAD、304 协商缓存
"""
import gzip, io, os, re, sys
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
GZIP_TYPES = ("text/", "application/javascript", "application/json",
              "application/xml", "image/svg+xml", "application/manifest+json")
GZIP_MIN = 1024          # 小于 1KB 不压（不值得）
CACHE_IMMUTABLE = "public, max-age=31536000, immutable"


def _parse_http_date(s):
    from email.utils import parsedate_to_datetime
    return int(parsedate_to_datetime(s).timestamp())


class Handler(SimpleHTTPRequestHandler):
    server_version = "LessonEng/1.0"
    protocol_version = "HTTP/1.1"      # 开启 keep-alive，复用连接

    def end_headers(self):
        # 带版本号（?v=）的资源视为不可变，长缓存；其它走协商缓存
        has_v = "v=" in (self.path or "")
        if has_v:
            self.send_header("Cache-Control", CACHE_IMMUTABLE)
        else:
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def do_GET(self):
        self._serve(write_body=True)

    def do_HEAD(self):
        self._serve(write_body=False)

    def _serve(self, write_body):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            # 目录请求（如访问 /）交给父类生成目录列表
            return super().do_GET() if write_body else super().do_HEAD()
        if not os.path.isfile(path):
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        ctype = self.guess_type(path)
        try:
            st = os.stat(path)
            f = open(path, "rb")
            data = f.read()
            f.close()
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        # 协商缓存：ETag + Last-Modified，命中返回 304（图片/音频等无 ?v= 的资源就不用重复下载）
        etag = '"%x-%x"' % (int(st.st_mtime), st.st_size)
        last_mod = self.date_time_string(st.st_mtime)
        inm = self.headers.get("If-None-Match")
        ims = self.headers.get("If-Modified-Since")
        not_modified = False
        if inm:
            not_modified = (inm.strip() == etag)
        elif ims:
            try:
                not_modified = (_parse_http_date(ims) >= int(st.st_mtime))
            except Exception:
                not_modified = False
        if not_modified:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.send_header("Last-Modified", last_mod)
            self.send_header("Cache-Control", CACHE_IMMUTABLE if "v=" in (self.path or "") else "no-cache")
            self.end_headers()
            return

        accepts_gzip = "gzip" in (self.headers.get("Accept-Encoding") or "")
        can_gzip = (accepts_gzip and len(data) >= GZIP_MIN
                    and any(ctype.startswith(t) or t in ctype for t in GZIP_TYPES))
        body = data
        if can_gzip:
            body = gzip.compress(data, compresslevel=6)

        # Range（音频拖动）——只在未压缩时处理，简化逻辑
        rng = self.headers.get("Range")
        start, end = 0, len(data) - 1
        partial = False
        if rng and not can_gzip:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = int(m.group(2))
                end = min(end, len(data) - 1)
                if start <= end:
                    partial = True

        if partial:
            body = data[start:end + 1]
            self.send_response(HTTPStatus.PARTIAL_CONTENT)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, len(data)))
        else:
            self.send_response(HTTPStatus.OK)

        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("ETag", etag)
        self.send_header("Last-Modified", last_mod)
        if can_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if write_body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    host = sys.argv[2] if len(sys.argv) > 2 else "0.0.0.0"
    httpd = ThreadingHTTPServer((host, port), partial(Handler, directory=ROOT))
    httpd.daemon_threads = True
    print("serving %s on http://%s:%d  (gzip + threads)" % (ROOT, host, port))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
