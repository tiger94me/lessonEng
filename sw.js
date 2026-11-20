/* =====================================================================
   课文随身学 · Service Worker（离线缓存）
   ---------------------------------------------------------------------
   目标：第一次打开后，断网也能进页面、做练习、听已经听过的音频。

   缓存分两类：
   1) shell（应用外壳）：index.html + 4 个脚本 + 图标。版本变了就整体换新。
   2) media（音频/图片）：按需缓存，跨版本保留，避免每次发版都重下 40MB 音频。
      家长上传的图片/音频在 IndexedDB 里，不归这里管。

   更新策略：
   - 页面导航：先走网络（拿到最新 index.html），断网才用缓存。
   - 静态文件：先用缓存，同时后台悄悄拉新版（stale-while-revalidate）。
     项目一直用 ?v= 版本号，所以新版本会以新的 URL 进缓存。
   - 音频/图片：缓存优先；音频支持 Range 请求（Safari/iPad 拖动进度、
     课本原声按时间片段播放都靠它），缓存里没有 206 响应时用缓存的整份文件切片返回。

   版本号：index.html 里注册时用 sw.js?v=<版本>，同时也决定缓存目录名。
   改动本文件或要强制刷新缓存时，把 index.html 里的 SW_VER 一起改掉。
   ===================================================================== */
"use strict";

/* 版本号来自注册 URL，例如 sw.js?v=20261118a → "20261118a" */
const SW_VER = (function () {
  try {
    return (new URL(self.location.href).searchParams.get("v") || "dev")
      .replace(/[^\w.-]/g, "").slice(0, 32) || "dev";
  } catch (e) { return "dev"; }
})();

const PREFIX = "lessoneng-";
const SHELL_CACHE = PREFIX + "shell-" + SW_VER;
const MEDIA_CACHE = PREFIX + "media";
const META_CACHE = PREFIX + "meta";

const SCOPE = self.registration.scope;
const INDEX_URL = new URL("index.html", SCOPE).href;

/* 单个媒体文件超过这个大小就不进缓存（课本整段音频约 1~3MB，正常都能进） */
const MEDIA_MAX_BYTES = 8 * 1024 * 1024;
/* 缓存占用超过配额的 85% 就不再往里塞新东西 */
const QUOTA_RATIO = 0.85;
/* 音频整份下载（补缓存）同时最多跑两个，别和正在播放的请求抢带宽 */
const WARM_CONCURRENCY = 2;

const OFFLINE_HTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<title>暂时连不上网 · 课文随身学</title>' +
  '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'background:#f2f5fc;color:#243044;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;padding:24px}' +
  '.box{background:#fff;border-radius:16px;padding:28px 24px;max-width:420px;text-align:center;' +
  'box-shadow:0 6px 24px rgba(79,110,247,.12)}h1{font-size:19px;margin:0 0 10px}' +
  'p{font-size:14px;line-height:1.7;color:#7b8798;margin:0 0 18px}' +
  'button{border:0;border-radius:12px;padding:11px 22px;font-size:15px;font-weight:600;' +
  'background:#4f6ef7;color:#fff;cursor:pointer}</style></head><body><div class="box">' +
  '<h1>📴 现在没有网络</h1><p>这一页还没缓存过。连上网络后再打开一次，之后断网也能学啦。</p>' +
  '<button onclick="location.reload()">重新加载</button></div></body></html>';

/* ---------------- 小工具 ---------------- */

function isMediaPath(path) {
  /* econ/ 里虽然有音频，但也有 HTML 页面；只按扩展名判定，HTML 走普通缓存 */
  return /\.(?:mp3|m4a|aac|wav|ogg|opus|webp|jpe?g|png|gif|svg)$/i.test(path);
}

function isAudioPath(path) {
  return /\.(?:mp3|m4a|aac|wav|ogg|opus)$/i.test(path);
}

async function roomFor(bytes) {
  try {
    if (!navigator.storage || !navigator.storage.estimate) return true;
    const est = await navigator.storage.estimate();
    if (!est || !est.quota) return true;
    /* 已经在这个缓存里的不算新占用：粗略按 0 处理，宁可多缓存一点 */
    return (est.usage || 0) + (bytes || 512 * 1024) < est.quota * QUOTA_RATIO;
  } catch (e) { return true; }
}

async function putSafe(cacheName, request, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
    return true;
  } catch (e) { return false; }   /* 配额满 / 不支持的响应 → 忽略，别影响播放 */
}

/* ---------------- install：把应用外壳整份放进缓存 ---------------- */

function coreUrlsFromHtml(html) {
  const urls = [];
  const seen = new Set();
  const add = function (raw) {
    if (!raw) return;
    try {
      const u = new URL(raw, INDEX_URL);
      if (u.origin !== self.location.origin) return;
      /* 按 pathname 去重：页面里带 ?v= 的地址优先，避免同一文件存两份 */
      const key = u.origin + u.pathname;
      if (seen.has(key)) return;
      seen.add(key);
      urls.push(u.href);
    } catch (e) { }
  };

  add(INDEX_URL);

  const re = /<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) add(m[1]);

  /* 图标等没有 <link> 引用的关键文件，手动补上 */
  [
    "manifest.json", "favicon.ico",
    "icons/icon-192.png", "icons/icon-512.png", "icons/icon-512-maskable.png",
    "icons/apple-touch-icon.png", "icons/favicon-32.png"
  ].forEach(function (p) { add(p); });
  return urls;
}

/* 固定兜底清单：拿不到 index.html 时（离线首访）至少缓存脚本本体 */
const CORE_FALLBACK = ["index.html", "app.min.js", "data.min.js", "units.min.js",
                       "audio/manifest.min.js"];

async function precache() {
  let html = "";
  try {
    const res = await fetch(INDEX_URL, { cache: "no-store", credentials: "same-origin" });
    if (res && res.ok) html = await res.text();
  } catch (e) { }

  const urls = html ? coreUrlsFromHtml(html)
                    : CORE_FALLBACK.map(function (p) { return new URL(p, SCOPE).href; });

  /* 版本对应的外壳缓存整体重建，避免旧文件残留 */
  try { await caches.delete(SHELL_CACHE); } catch (e) { }
  const cache = await caches.open(SHELL_CACHE);

  if (html) {
    try {
      await cache.put(INDEX_URL, new Response(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" }
      }));
    } catch (e) { }
  }

  await Promise.all(urls.map(async function (u) {
    if (u === INDEX_URL) return;
    try {
      const res = await fetch(u, { cache: "reload", credentials: "same-origin" });
      if (res && res.ok) await cache.put(u, res);
    } catch (e) { }
  }));

  /* 记一笔：哪些外壳缓存是"当前"的，方便 activate 时只删旧的 */
  try {
    const meta = await caches.open(META_CACHE);
    await meta.put(new URL("shell", SCOPE).href, new Response(SHELL_CACHE));
  } catch (e) { }
}

self.addEventListener("install", function (event) {
  event.waitUntil((async function () {
    await precache();
    /* 没有正在使用的页面时才立刻接管；有页面开着就等它关掉，避免换缓存换到一半 */
    try {
      const cs = await self.clients.matchAll({ includeUncontrolled: false, type: "window" });
      if (!cs.length) await self.skipWaiting();
    } catch (e) { }
  })());
});

/* ---------------- activate：清掉旧外壳缓存，保留 media ---------------- */

self.addEventListener("activate", function (event) {
  event.waitUntil((async function () {
    try {
      const names = await caches.keys();
      await Promise.all(names.map(function (n) {
        if (n.indexOf(PREFIX) !== 0) return null;
        if (n === SHELL_CACHE || n === MEDIA_CACHE || n === META_CACHE) return null;
        if (n.indexOf(PREFIX + "shell-") === 0) return caches.delete(n);
        return null;
      }));
    } catch (e) { }
    try { await self.clients.claim(); } catch (e) { }
  })());
});

/* ---------------- 导航：网络优先 ---------------- */

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    let done = false;
    const t = setTimeout(function () { if (!done) { done = true; reject(new Error("timeout")); } }, ms);
    promise.then(function (v) {
      if (done) return; done = true; clearTimeout(t); resolve(v);
    }, function (e) {
      if (done) return; done = true; clearTimeout(t); reject(e);
    });
  });
}

/* 只有主页（"/" 或 "/index.html"）才当"应用外壳"处理。
   econ/ 是嵌在页面里的 iframe，它的导航请求也是 navigate 模式，
   不能把它的内容写进首页缓存，否则断网时主页会变成 econ 页面。 */
const ROOT_PATH = new URL(SCOPE).pathname;
const INDEX_PATH = new URL("index.html", SCOPE).pathname;

function isShellNav(url) {
  return url.pathname === ROOT_PATH || url.pathname === INDEX_PATH;
}

/* cacheKey：这个页面存在缓存里的键；fallbackShell=true 时断网返回"离线提示页" */
async function navigate(request, cacheKey, fallbackShell) {
  try {
    const res = await withTimeout(fetch(request), 5000);
    if (res && res.ok) {
      try {
        const cache = await caches.open(SHELL_CACHE);
        if (!/no-store/i.test(res.headers.get("cache-control") || "")) {
          cache.put(cacheKey, res.clone());
        }
      } catch (e) { }
      return res;
    }
    throw new Error("http " + (res && res.status));
  } catch (e) {
    const cache = await caches.open(SHELL_CACHE);
    const hit = await cache.match(cacheKey) ||
      (fallbackShell ? await cache.match(new URL("./", SCOPE).href) : null);
    if (hit) return hit;
    if (!fallbackShell) return Response.error();
    return new Response(OFFLINE_HTML, {
      status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }
}

/* ---------------- 普通静态文件：缓存优先 + 后台更新 ---------------- */

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  const network = fetch(request).then(function (res) {
    if (res && res.ok && res.type !== "opaque") {
      cache.put(request, res.clone()).catch(function () { });
    }
    return res;
  }).catch(function () { return null; });
  if (hit) return hit;               /* 有缓存先用，新版在后台进缓存 */
  const res = await network;
  if (res) return res;
  return Response.error();
}

/* ---------------- 音频/图片：缓存优先，音频支持 Range ---------------- */

const warming = new Set();
let warmActive = 0;

/* 先把整份音频拉下来备用（Range 请求只拿到片段，没法整份进缓存） */
async function warmAudio(url) {
  if (warming.has(url) || warmActive >= WARM_CONCURRENCY) return;
  const cache = await caches.open(MEDIA_CACHE);
  if (await cache.match(url)) return;
  warming.add(url);
  warmActive++;
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res || !res.ok) return;
    const len = +(res.headers.get("content-length") || 0);
    if (len > MEDIA_MAX_BYTES) return;
    if (!(await roomFor(len || 1024 * 1024, MEDIA_CACHE))) return;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MEDIA_MAX_BYTES) return;
    await putSafe(MEDIA_CACHE, url, new Response(buf, {
      headers: {
        "Content-Type": res.headers.get("Content-Type") || "audio/mpeg",
        "Content-Length": String(buf.byteLength)
      }
    }));
  } catch (e) {
  } finally {
    warming.delete(url);
    warmActive--;
  }
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!m) return null;
  let start, end;
  if (m[1] === "") {
    /* bytes=-500：最后 500 字节 */
    const n = parseInt(m[2], 10);
    if (!isFinite(n) || n <= 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === "" ? size - 1 : parseInt(m[2], 10);
  }
  if (!isFinite(start) || !isFinite(end)) return null;
  end = Math.min(end, size - 1);
  if (start > end || start >= size) return null;
  return { start: start, end: end };
}

async function rangedResponse(cached, rangeHeader) {
  const buf = await cached.arrayBuffer();
  const size = buf.byteLength;
  const r = parseRange(rangeHeader, size);
  if (!r) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size, "Accept-Ranges": "bytes" }
    });
  }
  const body = buf.slice(r.start, r.end + 1);
  return new Response(body, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": cached.headers.get("Content-Type") || "audio/mpeg",
      "Content-Length": String(body.byteLength),
      "Content-Range": "bytes " + r.start + "-" + r.end + "/" + size,
      "Accept-Ranges": "bytes"
    }
  });
}

/* 缓存里的整份音频默认没有 Accept-Ranges 头，Safari/Chrome 会当成"不可跳转"，
   点课文句子要"从这一句开始放"就会失败。这里补上，让浏览器愿意发 Range 请求，
   再由下面的 rangedResponse 从缓存切片返回。 */
async function withRangeHeaders(res) {
  const headers = new Headers(res.headers);
  headers.set("Accept-Ranges", "bytes");
  if (!headers.has("Content-Length")) {
    const blob = await res.blob();
    headers.set("Content-Length", String(blob.size));
    return new Response(blob, { status: res.status, statusText: res.statusText, headers: headers });
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: headers });
}

async function media(request) {
  const url = request.url;
  const range = request.headers.get("range");
  const cache = await caches.open(MEDIA_CACHE);
  const hit = await cache.match(url);

  if (hit) {
    return range ? rangedResponse(hit, range) : withRangeHeaders(hit);
  }

  /* 没缓存又要求 Range：先让浏览器正常播（不等缓存），后台补整份 */
  if (range) {
    if (isAudioPath(new URL(url).pathname)) warmAudio(url);
    return fetch(request);
  }

  const res = await fetch(request);
  if (res && res.ok && res.status === 200) {
    const len = +(res.headers.get("content-length") || 0);
    if (len <= MEDIA_MAX_BYTES && (await roomFor(len || 1024 * 1024, MEDIA_CACHE))) {
      const clone = res.clone();
      putSafe(MEDIA_CACHE, url, clone);
    }
  }
  return res;
}

/* ---------------- fetch 分流 ---------------- */

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;   /* 跨域（统计、字体）交给网络 */
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (request.mode === "navigate") {
    if (isShellNav(url)) event.respondWith(navigate(request, INDEX_URL, true));
    else event.respondWith(navigate(request, url.href, false));
    return;
  }
  if (isMediaPath(url.pathname)) {
    event.respondWith(media(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});

/* ---------------- 给页面用的消息通道 ---------------- */

self.addEventListener("message", function (event) {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    try { self.skipWaiting(); } catch (e) { }
  } else if (data.type === "CLEAR_MEDIA") {
    event.waitUntil(caches.delete(MEDIA_CACHE));
  } else if (data.type === "STATUS" && event.source) {
    event.waitUntil((async function () {
      let mediaBytes = 0, mediaCount = 0;
      try {
        const cache = await caches.open(MEDIA_CACHE);
        const keys = await cache.keys();
        mediaCount = keys.length;
        for (let i = 0; i < keys.length; i++) {
          const r = await cache.match(keys[i]);
          if (r) {
            const b = await r.blob();
            mediaBytes += b.size;
          }
        }
      } catch (e) { }
      event.source.postMessage({
        type: "STATUS", version: SW_VER, mediaCount: mediaCount, mediaBytes: mediaBytes
      });
    })());
  }
});
