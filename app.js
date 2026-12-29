/* ================= 英语课文学习讲解 · 应用逻辑 ================= */
"use strict";

/* ---------- 小工具 ---------- */
function $(sel, root) { return (root || document).querySelector(sel); }
function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function sample(arr, n) { return shuffle(arr).slice(0, Math.max(0, n)); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
/* 从池中取 n 个“键值互不相同”的元素（排除 exclude 文本），避免出现重复选项 */
function pickDistinct(pool, n, keyFn, exclude) {
  const used = {};
  (exclude || []).forEach(function (t) { used[normKey(t)] = 1; });
  const out = [];
  const arr = shuffle(pool);
  for (let i = 0; i < arr.length && out.length < n; i++) {
    const t = normKey(keyFn(arr[i]));
    if (used[t]) continue;
    used[t] = 1;
    out.push(arr[i]);
  }
  return out;
}
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function todayISO(d) {
  const t = d || new Date();
  return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate());
}
function addDaysISO(iso, days) {
  const p = iso.split("-");
  const d = new Date(+p[0], +p[1] - 1, +p[2]);
  d.setDate(d.getDate() + days);
  return todayISO(d);
}
function loadJSON(key, def) {
  try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); }
  catch (e) { return def; }
}
function saveJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}
function hashId(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return "id" + (h >>> 0).toString(36);
}

/* ---------- 全局状态 ---------- */
const K_SETTINGS = "eclass.settings.v1";
/* 内置/上传音频的缓存版本号：音频文件有改动就改这里，强制浏览器重新拉取 */
const AUDIO_VER = "20261114b";
const K_SRS = "eclass.srs.v1";
const K_WRONG = "eclass.wrong.v1";
const K_CUSTOM = "eclass.custom.v1";

const S = {
  tab: "lesson",
  rate: 0.92,
  autoSpeak: true,
  voiceMode: "auto",
  showZh: true,
  unit: "unit3",    // 当前内置单元：unit1 / unit2 / unit3 / unit4 / unit5 / unit6
  monDir: "mix",    // 消灭怪兽出题方向：zh2en 中→英 / en2zh 英→中 / mix 混合
  custom: null,     // 自定义课文模型
  customCache: null, // 切回内置时暂存的自定义课文
  quiz: null,       // 当前测验
  lastTab: "lesson"
};

/* ---------- 语音 TTS（三级兜底：浏览器语音 → 离线音频包 → 在线发音） ---------- */
let VOICES = [];
function initVoices() {
  if (typeof speechSynthesis === "undefined") return;
  VOICES = speechSynthesis.getVoices();
}
function hasBrowserEnVoice() {
  return VOICES.some(function (v) { return /^en[-_]?/i.test(v.lang); });
}
function pickVoice() {
  const en = VOICES.filter(function (v) { return /^en[-_]?/i.test(v.lang); });
  if (!en.length) return null;
  const prefer = [/google us english/i, /microsoft (aria|jenny|zira|emma)/i, /samantha|karen|moira/i, /en[-_]us/i];
  for (let i = 0; i < prefer.length; i++) {
    const hit = en.find(function (v) { return prefer[i].test(v.name); });
    if (hit) return hit;
  }
  return en[0];
}
function normKey(s) { return String(s).replace(/\s+/g, " ").trim(); }
function offlineManifest() {
  try { return (typeof window !== "undefined" && window.OFFLINE_AUDIO) || {}; }
  catch (e) { return {}; }
}
/* 课本真人音频清单（朗读覆盖合成音；例句文件内容含多句，只通过专门按钮播放） */
function textbookAudioManifest() {
  if (TTS._tb) return TTS._tb;
  const m = {};
  (typeof WORDS !== "undefined" ? WORDS : []).forEach(function (w) {
    if (w.audio && w.audio.word) m[normKey(w.en)] = w.audio.word;
  });
  TTS._tb = m;
  return m;
}

const TTS = {
  _el: null,
  _ctx: null,
  _fails: 0,
  _lastErr: "",
  /* 预取音频到 blob 缓存：域名隧道 TTFB 1s+ 时，边点边下会超时；提前下好则点即响 */
  _blobs: {},
  prefetch: function (paths, capBytes) {
    if (!window.fetch || !paths || !paths.length) return;
    const self = this, cap = capBytes || 3 * 1024 * 1024;
    let used = 0, i = 0, active = 0;
    const next = function () {
      while (active < 6 && i < paths.length) {
        const p = paths[i++];
        if (!p || /^blob:/i.test(p) || self._blobs[p]) continue;
        active++;
        fetch(p, { cache: "force-cache" }).then(function (r) {
          if (!r.ok) throw new Error("http " + r.status);
          return r.blob();
        }).then(function (b) {
          if (used + b.size > cap) return;
          used += b.size; self._blobs[p] = URL.createObjectURL(b);
        }).catch(function () {}).then(function () { active--; next(); });
      }
    };
    next();
  },
  SILENCE: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=",
  /* iOS：必须复用"同一个已被用户手势解锁过的 <audio>"，程序化播放才不会被拦 */
  _ensureEl: function () {
    if (this._el) return this._el;
    let a;
    try { a = new Audio(); } catch (e) { return null; }
    try { a.preload = "auto"; a.setAttribute("playsinline", ""); a.setAttribute("webkit-playsinline", ""); } catch (e) {}
    try { a.style.display = "none"; document.body.appendChild(a); } catch (e) {}
    this._el = a;
    return a;
  },
  /* 首次用户触摸时调用：resume AudioContext + 用单例播放静音来"解锁"该元素 */
  unlock: function () {
    try {
      const C = window.AudioContext || window.webkitAudioContext;
      if (C) { this._ctx = this._ctx || new C(); if (this._ctx.state === "suspended" && this._ctx.resume) this._ctx.resume(); }
    } catch (e) {}
    const a = this._ensureEl();
    if (a && !a.__unlocked) {
      a.__unlocked = 1;
      try {
        a.src = this.SILENCE; a.volume = 0;
        const p = a.play();
        if (p && p.catch) p.catch(function () {});
        setTimeout(function () { try { a.volume = 1; } catch (e) {} }, 150);
      } catch (e) {}
    }
    /* 同一手势内把系统语音也解锁：播一个空 utterance（不 cancel，避免吞后续语音） */
    try {
      if (typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined" && !this._voiceUnlocked) {
        this._voiceUnlocked = 1;
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0; u.rate = 1;
        speechSynthesis.speak(u);
      }
    } catch (e) {}
  },
  mode: "auto",            // auto | browser | offline | online
  browserBroken: false,
  probeDone: false,
  _audio: null,
  _watchdog: null,
  _seq: 0,
  _failToasted: false,
  init: function () {
    const self = this;
    if (typeof speechSynthesis === "undefined") { this.probeDone = true; return; }
    initVoices();
    if (speechSynthesis.onvoiceschanged !== undefined) {
      speechSynthesis.onvoiceschanged = function () { initVoices(); self.probeDone = true; };
    }
    setTimeout(function () { self.probeDone = true; }, 2500);
  },
  chain: function () {
    if (this.mode === "browser") return ["browser"];
    if (this.mode === "offline") return ["offline", "online"];
    if (this.mode === "online") return ["online"];
    const c = [];
    if (!this.browserBroken && (hasBrowserEnVoice() || !this.probeDone)) c.push("browser");
    c.push("offline", "online");
    return c;
  },
  stop: function () {
    this._seq++;
    if (this._watchdog) { clearTimeout(this._watchdog); this._watchdog = null; }
    if (this._audio) {
      const old = this._audio; this._audio = null;
      try { old.onerror = null; old.onended = null; } catch (e) {}
      try { old.pause(); } catch (e) {}
      /* 注意：不要 removeAttribute('src')——iOS 上清掉会丢失"手势解锁"状态，
         之后程序化播放又会被拦。单例元素保持解锁即可。 */
    }
    try {
      if (typeof speechSynthesis !== "undefined" && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    } catch (e) {}
  },
  speak: function (text, opts) {
    text = String(text == null ? "" : text).trim();
    if (!text) return;
    this.stop();
    const seq = this._seq;
    let modes = this.chain();
    /* iPadOS Safari 的系统语音可能"onstart 照常但实际无声"（静音键/webview），
       若离线音频包能覆盖这段文本，iOS 上优先走离线包，保证真出声。 */
    if (isIOS() && modes.indexOf("browser") >= 0 && this._offlineCovers(text)) {
      modes = ["offline", "browser", "online"];
    }
    this._try(text, opts || {}, modes, 0, seq);
  },
  _offlineCovers: function (text) {
    try {
      const man = (typeof OFFLINE_AUDIO !== "undefined") ? OFFLINE_AUDIO : null;
      if (!man) return false;
      return !!(this._exactChunkFiles(text, man) || this._greedyFiles(text, man));
    } catch (e) { return false; }
  },
  _try: function (text, opts, modes, i, seq) {
    if (seq !== this._seq) return;
    if (i >= modes.length) {
      if (!this._failToasted) {
        this._failToasted = true;
        toast("没有播放出声音：可在顶部选择其它“发音源”，或检查网络/音量");
        const self = this;
        setTimeout(function () { self._failToasted = false; }, 6000);
      }
      return;
    }
    const mode = modes[i];
    const self = this;
    const next = function (ok) {
      if (!ok && seq === self._seq) {
        if (mode === "browser") self.browserBroken = true;
        self._try(text, opts, modes, i + 1, seq);
      }
    };
    if (mode === "browser") this._speakBrowser(text, opts, seq, next);
    else if (mode === "offline") this._speakOffline(text, opts, seq, next);
    else this._speakOnline(text, opts, seq, next);
  },
  _splitChunks: function (text) {
    if (text.length <= 180) return [text];
    /* 老版 iPad Safari 不支持后行断言 (?<=...)，会抛 SyntaxError 让整个脚本加载失败。
       改成手工切分：只在「句末标点 + 空白」处断开，效果相同。 */
    const parts = [];
    let cur = "";
    const chars = String(text);
    for (let i = 0; i < chars.length; i++) {
      cur += chars[i];
      const isEnd = chars[i] === "." || chars[i] === "!" || chars[i] === "?";
      const nextIsSpace = i + 1 < chars.length && /\s/.test(chars[i + 1]);
      if (isEnd && nextIsSpace) {
        /* 把紧跟的空白也吃掉，避免下一段开头带空格 */
        while (i + 1 < chars.length && /\s/.test(chars[i + 1])) i++;
        parts.push(cur);
        cur = "";
      }
    }
    if (cur) parts.push(cur);
    if (!parts.length) parts.push(text);
    const out = [];
    let buf = "";
    parts.forEach(function (p) {
      if ((buf + " " + p).trim().length <= 180) buf = (buf ? buf + " " : "") + p;
      else { if (buf) out.push(buf); buf = p; }
    });
    if (buf) out.push(buf);
    return out;
  },
  _speakBrowser: function (text, opts, seq, next) {
    if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return next(false);
    const self = this;
    try {
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice();
      if (v) u.voice = v;
      u.lang = v ? v.lang : "en-US";
      u.rate = opts.rate || S.rate;
      u.pitch = 1;
      let started = false;
      u.onstart = function () { started = true; if (self._watchdog) { clearTimeout(self._watchdog); self._watchdog = null; } };
      u.onerror = function () { if (!started) next(false); };
      if (opts.onend) u.onend = opts.onend;
      try { if (speechSynthesis.paused && speechSynthesis.resume) speechSynthesis.resume(); } catch (e) {}
      speechSynthesis.speak(u);
      self._watchdog = setTimeout(function () { if (!started) next(false); }, isIOS() ? 2800 : 1800);
    } catch (e) { next(false); }
  },
  /* 贪心匹配：把文本按清单里的键逐段消费（支持多句拼接，如全文连读）；
     个别词未命中时跳过该词继续，未命中比例过高则放弃 */
  _greedyFiles: function (text, manifest) {
    const t = normKey(text);
    const keys = Object.keys(manifest);
    let pos = 0, guard = 0, gaps = 0, segs = 0;
    const files = [];
    while (pos < t.length) {
      while (pos < t.length && /\s/.test(t[pos])) pos++;
      if (pos >= t.length) break;
      let best = null;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k.length > 1 && t.startsWith(k, pos) && (!best || k.length > best.length)) best = k;
      }
      if (++guard > 600) return null;
      if (!best) {
        gaps++; segs++;
        const sp = t.indexOf(" ", pos);
        if (sp < 0) break;
        pos = sp + 1;
        continue;
      }
      segs++;
      files.push(manifest[best]);
      pos += best.length;
    }
    if (!files.length) return null;
    if (segs && gaps / segs > 0.25) return null;
    return files;
  },
  _exactChunkFiles: function (text, manifest) {
    const chunks = this._splitChunks(text).map(function (c) { return normKey(c); });
    const files = [];
    for (let i = 0; i < chunks.length; i++) {
      if (!manifest[chunks[i]]) return null;
      files.push(manifest[chunks[i]]);
    }
    return files;
  },
  /* iOS/WebKit 友好地创建 Audio：显式 preload + playsinline */
  _mkAudio: function (path) {
    const a = new Audio();
    try { a.preload = "auto"; } catch (e) {}
    try { a.setAttribute("playsinline", ""); a.setAttribute("webkit-playsinline", ""); } catch (e) {}
    a.src = path;
    return a;
  },
  /* Safari 在 readyState=0 时设置 playbackRate 可能抛异常 → 必须 try 包裹、并在 canplay 后重设 */
  _safeRate: function (a, rate) {
    const r = Math.min(2, Math.max(0.5, rate || S.rate || 1));
    try { a.defaultPlaybackRate = r; } catch (e) {}
    try { a.playbackRate = r; } catch (e) {}
    return r;
  },
  /* 播放：失败等 350ms/canplaythrough 再重试一次，仍失败才回调 onFail（iOS 未解锁手势时常见） */
  _startPlay: function (a, rate, onFail) {
    const self = this;
    const r = this._safeRate(a, rate);
    let retried = false;
    let started = false;
    const onPlaying = function () { started = true; if (self._watchdog) { clearTimeout(self._watchdog); self._watchdog = null; } };
    a.addEventListener("playing", onPlaying, { once: true });
    /* 隧道很慢时 play() 可能既不报错也不开始 → 3 秒还没出声就判失败，触发回退 */
    if (self._watchdog) { clearTimeout(self._watchdog); }
    self._watchdog = setTimeout(function () {
      self._watchdog = null;
      if (!started && a.readyState === 0 && self._seq) {
        self._fails++; self._lastErr = "stalled(3s) readyState=0 @ " + String(a.currentSrc || a.src).split("/").pop();
        if (onFail) onFail();
      }
    }, 3000);
    const fixRate = function () { try { a.playbackRate = r; } catch (e) {} };
    a.addEventListener("canplay", fixRate, { once: true });
    const attempt = function () {
      let pr;
      try { pr = a.play(); } catch (e) { if (onFail) onFail(); return; }
      if (pr && pr.catch) pr.catch(function () {
        if (retried) { self._fails++; self._lastErr = "play rejected/blocked @ " + String(a.currentSrc || a.src).split("/").pop(); if (onFail) onFail(); return; }
        retried = true;
        let fired = false;
        const retry = function () { if (fired) return; fired = true; fixRate(); attempt(); };
        a.addEventListener("canplaythrough", retry, { once: true });
        setTimeout(retry, 350);
      });
    };
    attempt();
    return a;
  },
  _playFiles: function (files, opts, seq, next) {
    const self = this;
    let idx = 0;
    (function playNext() {
      if (seq !== self._seq) return;
      if (idx >= files.length) { if (opts.onend) opts.onend(); return; }
      const a = self._ensureEl();
      if (!a) return next(false);
      const file = files[idx++];
      try { a.pause(); a.src = file; a.currentTime = 0; } catch (e) { return next(false); }
      self._audio = a;
      a.onerror = function () { next(false); };
      a.onended = function () { if (seq === self._seq) { if (idx < files.length) playNext(); else if (opts.onend) opts.onend(); } };
      self._startPlay(a, opts.rate, function () { if (seq === self._seq) next(false); });
    })();
  },
  playFile: function (path, opts) {
    opts = opts || {};
    if (this._blobs && this._blobs[path]) path = this._blobs[path];
    this.stop();
    const self = this;
    const seq = this._seq;
    /* blob: URL 在页面刷新后必然失效。播放前先查一遍：
       只要能按 blobKey 找回原始文件，就直接换成新 URL，不用等 onerror。 */
    if (/^blob:/i.test(String(path || "")) && this._blobKeyOf(path)) {
      if (!this._blobUrlAlive(path)) {
        reviveBlobUrl(path).then(function (fresh) {
          if (fresh && fresh !== path) self.playFile(fresh, opts);
          else if (opts.fallback) opts.fallback();
        });
        return;
      }
    }
    const a = this._ensureEl();
    if (!a) {
      reviveBlobUrl(path).then(function (fresh) {
        if (fresh && fresh !== path) self.playFile(fresh, opts);
        else if (opts.fallback) opts.fallback();
      });
      return;
    }
    try { a.pause(); } catch (e) {}
    try { a.src = path; a.currentTime = 0; } catch (e) {}
    this._audio = a;
    a.onerror = function () {
      const e = a.error || {};
      self._fails++; self._lastErr = "error " + (e.code != null ? e.code : "?") + " " + (e.message || "") + " @ " + String(path).split("/").pop();
      if (self._playByBlobKey(path, opts, seq)) return;
      reviveBlobUrl(path).then(function (fresh) {
        if (fresh && fresh !== path) self.playFile(fresh, opts);
        else if (opts.fallback) opts.fallback();
      });
    };
    this._startPlay(a, opts.rate, function () {
      if (self._seq !== seq) return;            /* 已被新的播放打断，忽略 */
      if (self._playByBlobKey(path, opts, seq)) return;
      reviveBlobUrl(path).then(function (fresh) {
        if (fresh && fresh !== path) self.playFile(fresh, opts);
        else if (opts.fallback) opts.fallback();
      });
    });
  },
  /* 这个 blob URL 在 tracks 里对应的 blobKey（没有则返回 null） */
  _blobKeyOf: function (url) {
    const m = (typeof currentModel === "function") ? currentModel() : null;
    const tracks = (m && m.tracks) || [];
    for (let i = 0; i < tracks.length; i++) {
      if (tracks[i].file === url && tracks[i].blobKey) return tracks[i].blobKey;
    }
    return null;
  },
  /* 判断 blob URL 是否还能取到内容（刷新后的旧 URL 会返回 404） */
  _blobUrlAlive: function (url) {
    try {
      const xhr = new XMLHttpRequest();
      xhr.open("HEAD", url, false);   /* 同步：只在点击瞬间做一次，开销可忽略 */
      xhr.send(null);
      return xhr.status >= 200 && xhr.status < 300;
    } catch (e) {
      return false;   /* 抛错=已失效 */
    }
  },
  /* 按失效的 blob URL 找回原始 Blob 并重播 */
  _playByBlobKey: function (deadUrl, opts, seq) {
    if (!/^blob:/i.test(String(deadUrl || ""))) return false;
    const m = currentModel();
    const tracks = (m && m.tracks) || [];
    let hit = null;
    for (let i = 0; i < tracks.length; i++) {
      if (tracks[i].file === deadUrl && tracks[i].blobKey) { hit = tracks[i]; break; }
    }
    if (!hit) return false;
    /* 同一个 blobKey 只重试一次，避免死循环 */
    if (this._blobRetry === hit.blobKey) return false;
    this._blobRetry = hit.blobKey;
    const self = this;
    dbGet(hit.blobKey).then(function (blob) {
      if (!blob) { self._blobRetry = null; if (opts && opts.fallback) opts.fallback(); return; }
      const url = URL.createObjectURL(blob);
      hit.file = url;   /* 修好模型里的 URL，后续播放直接可用 */
      self._blobRetry = null;
      self.playFile(url, opts);
    }).catch(function () { self._blobRetry = null; if (opts && opts.fallback) opts.fallback(); });
    return true;
  },
  _speakOffline: function (text, opts, seq, next) {
    const manifest = Object.assign({}, offlineManifest(), textbookAudioManifest());
    const files = this._greedyFiles(text, manifest) || this._exactChunkFiles(text, manifest);
    if (!files) return next(false);
    this._playFiles(files, opts, seq, next);
  },
  _speakOnline: function (text, opts, seq, next) {
    const self = this;
    const chunks = this._splitChunks(text);
    /* 在线发音源有多个：有道主用，失败再换一个。
       以前只有有道一条，被墙/限流时整句就静默没声，孩子以为是"部分句子没声音"。 */
    const SOURCES = [
      function (t) { return "https://dict.youdao.com/dictvoice?audio=" + encodeURIComponent(t) + "&type=2"; },
      function (t) { return "https://api.dictionaryapi.dev/media/pronunciations/en/" + encodeURIComponent(String(t).toLowerCase().replace(/[^a-z]/g, "")) + "-us.mp3"; }
    ];
    let idx = 0;
    const playChunk = function (ci, srcIdx) {
      if (seq !== self._seq) return;
      if (ci >= chunks.length) { if (opts.onend) opts.onend(); return; }
      const c = chunks[ci];
      if (srcIdx >= SOURCES.length) { next(false); return; }
      let a;
      try { a = new Audio(SOURCES[srcIdx](c)); } catch (e) { playChunk(ci, srcIdx + 1); return; }
      self._safeRate(a, opts.rate || S.rate);
      self._audio = a;
      a.onerror = function () { playChunk(ci, srcIdx + 1); };
      a.onended = function () { if (seq === self._seq) playChunk(ci + 1, 0); };
      const pr = a.play();
      if (pr && pr.catch) pr.catch(function () { playChunk(ci, srcIdx + 1); });
    };
    playChunk(0, 0);
    idx = chunks.length;   /* 保留变量避免 lint 报未使用 */
  }
};
function speak(text, opts) { TTS.speak(text, opts); }
function stopSpeak() { TTS.stop(); }

/* ---------- 生词本（间隔复习 +1/+3/+7/+16/+35） ---------- */
const SRS_INTERVALS = [1, 3, 7, 16, 35];
let SRS = null;
function initSRS() {
  SRS = loadJSON(K_SRS, null);
  if (!SRS || !SRS.items) {
    SRS = { seededAt: todayISO(), items: {} };
    SEED_SRS.forEach(function (s) {
      SRS.items[s.en] = { zh: s.zh, ex: s.ex, level: 0, due: addDaysISO("2026-10-22", 1), state: "待复习", src: "预录" };
    });
    saveSRS();
  }
}
function saveSRS() { saveJSON(K_SRS, SRS); }
function srsAdd(en, zh, ex, src) {
  if (!en) return false;
  if (SRS.items[en]) return false;
  SRS.items[en] = { zh: zh || "", ex: ex || "", level: 0, due: todayISO(), state: "待复习", src: src || "自录" };
  saveSRS();
  return true;
}
function srsRemove(en) { delete SRS.items[en]; saveSRS(); }
function srsReset(en) {
  const it = SRS.items[en]; if (!it) return;
  it.level = 0; it.due = todayISO(); it.state = "待复习"; saveSRS();
}
function srsUpdate(en, correct) {
  const it = SRS.items[en]; if (!it) return;
  if (correct) {
    it.level = Math.min((it.level || 0) + 1, 5);
    if (it.level >= 5) { it.state = "已掌握"; it.due = ""; }
    else { it.state = "复习中"; it.due = addDaysISO(todayISO(), SRS_INTERVALS[it.level]); }
  } else {
    it.level = Math.max(0, (it.level || 0) - 1);
    it.state = "待复习"; it.due = todayISO();
  }
  saveSRS();
}
function srsDueList() {
  const t = todayISO();
  return Object.keys(SRS.items).filter(function (k) {
    const it = SRS.items[k];
    return it.state !== "已掌握" && it.due && it.due <= t;
  });
}

/* ---------- 错题本 ---------- */
let WRONG = [];
function loadWrong() { WRONG = loadJSON(K_WRONG, []); }
function saveWrong() { saveJSON(K_WRONG, WRONG.slice(0, 120)); }
function addWrong(q, title) {
  if (WRONG.some(function (w) { return w.id === q.id; })) return;
  const copy = {};
  for (var k in q) copy[k] = q[k];
  copy.title = title || "";
  copy.time = todayISO();
  WRONG.push(copy);
  saveWrong();
}
function clearWrong() { WRONG = []; saveWrong(); }

/* ---------- 设置 ---------- */
function loadSettings() {
  const s = loadJSON(K_SETTINGS, {});
  if (s.rate) S.rate = s.rate;
  if (typeof s.autoSpeak === "boolean") S.autoSpeak = s.autoSpeak;
  if (s.voiceMode) { S.voiceMode = s.voiceMode; TTS.mode = s.voiceMode; }
  /* 上次学的是哪个单元（Unit 3 / Unit 4） */
  if (s.unit === "unit1" || s.unit === "unit2" || s.unit === "unit3" || s.unit === "unit4" || s.unit === "unit5" || s.unit === "unit6") S.unit = s.unit;
  if (s.monDir === "zh2en" || s.monDir === "en2zh" || s.monDir === "mix") S.monDir = s.monDir;
}

/* ---------- 课文模型 ---------- */
function builtinModel() {
  const zhMap = {};
  UNIT_TEXT.forEach(function (sec) {
    sec.lines.forEach(function (l) { if (l.zh) zhMap[l.en] = l.zh; });
  });
  PATTERNS.forEach(function (p) {
    p.examples.forEach(function (e) { zhMap[e.en] = e.zh; });
  });
  const pool = LISTEN_SENTS.slice();
  PASSAGES.forEach(function (p) { pool.push.apply(pool, p.sents); });
  PATTERNS.forEach(function (p) {
    p.examples.forEach(function (e) { pool.push(e.en); });
  });
  return {
    kind: "builtin",
    id: "unit3",
    title: "外研社五上 · Unit 3 Happy together",
    words: WORDS,
    phrases: PHRASES,
    patterns: PATTERNS,
    grammarPoints: GRAMMAR_POINTS,
    grammarQs: GRAMMAR_QS,
    writeTasks: WRITE_TASKS,
    speakTask: SPEAK_TASK,
    storyEvents: STORY_EVENTS,
    storyTF: STORY_TF,
    listenSents: LISTEN_SENTS,
    reorderSents: pool.filter(function (s) {
      const wc = wordTokens(s).length;
      return wc >= 4 && wc <= 9;
    }),
    passages: PASSAGES,
    unitText: UNIT_TEXT,
    sentencePool: pool,
    zhMap: zhMap
  };
}
function currentModel() {
  if (S.custom) return S.custom;
  if (S.unit === "unit1" || S.unit === "unit2" || S.unit === "unit4" || S.unit === "unit5" || S.unit === "unit6") return builtinUnitModel(S.unit);
  return builtinModel();
}

/* ================= 内置单元（Unit 1 / Unit 2 / Unit 4） =================
   课文/图片/音频都随程序一起发布（units.js + scenes/unitN + audio/unitN），
   孩子点一下就能学，不需要家长上传任何东西。
   复用「上传课文」的 buildCustom 管线（章节切板块、短语抽取、句式识别），
   再把内置媒体按文件名挂上去：页面图 UnitN_p01..p12 → 每章绑自己那页；
   整段原声 UnitN_Start_up… → 走时间轴对齐；单词音频 <词>_朗读.mp3 → 词汇卡。 */
const _unitCache = {};
function builtinUnitModel(id) {
  if (_unitCache[id]) return _unitCache[id];
  let text = null, meta = null, title = "";
  if (id === "unit1" && typeof UNIT1_TEXT !== "undefined") { text = UNIT1_TEXT; meta = UNIT1_META; title = "Unit 1 What's on your plate?"; }
  else if (id === "unit2" && typeof UNIT2_TEXT !== "undefined") { text = UNIT2_TEXT; meta = UNIT2_META; title = "Unit 2 A green life"; }
  else if (id === "unit4" && typeof UNIT4_TEXT !== "undefined") { text = UNIT4_TEXT; meta = UNIT4_META; title = "Unit 4 A better me"; }
  else if (id === "unit5" && typeof UNIT5_TEXT !== "undefined") { text = UNIT5_TEXT; meta = UNIT5_META; title = "Unit 5 Look into the future"; }
  else if (id === "unit6" && typeof UNIT6_TEXT !== "undefined") { text = UNIT6_TEXT; meta = UNIT6_META; title = "Unit 6 Enjoy the festivals"; }
  if (!text || !meta) return builtinModel();
  const m = buildCustom(text, title);
  m.kind = "builtin";
  m.id = id;
  m.title = meta.title || title;
  /* 词汇/短语只保留"本单元要学的"：必须放在 attachBundledMedia 之前，
     这样按文件名挂单词音频时能挂到正确的词上。 */
  applyUnitLists(m);
  /* 语法页：用教材解读的「语法详解」替换自动生成的（目前只有 Unit 4 有） */
  if (id === "unit4" && typeof UNIT4_KEY !== "undefined" && UNIT4_KEY.grammarPoints && UNIT4_KEY.grammarPoints.length) {
    m.grammarPoints = UNIT4_KEY.grammarPoints;
  }
  if (id === "unit5" && typeof UNIT5_KEY !== "undefined" && UNIT5_KEY.grammarPoints && UNIT5_KEY.grammarPoints.length) {
    m.grammarPoints = UNIT5_KEY.grammarPoints;
  }
  if (id === "unit6" && typeof UNIT6_KEY !== "undefined" && UNIT6_KEY.grammarPoints && UNIT6_KEY.grammarPoints.length) {
    m.grammarPoints = UNIT6_KEY.grammarPoints;
  }
  /* 判断题只取「故事/短文」板块：封面和学习目标里多是短语罗列，
     拿来出「判断对错」既容易歧义也没意思。Unit 5 另有整理好的题库。 */
  m.storyTF = buildStoryTFFromSections(m);
  if (id === "unit5") {
    if (typeof UNIT5_TF !== "undefined") m.storyTF = UNIT5_TF;
    const ps = buildPassagesFromSections(m);
    if (ps.length) m.passages = ps;
  }
  if (id === "unit6") {
    if (typeof UNIT6_TF !== "undefined") m.storyTF = UNIT6_TF;
    const ps = buildPassagesFromSections(m);
    if (ps.length) m.passages = ps;
  }
  attachBundledMedia(m, meta);
  _unitCache[id] = m;
  return m;
}
function unit4Model() { return builtinUnitModel("unit4"); }
/* 用单元自带的词表/短语表覆盖自动生成的结果（内置单元用） */
function applyUnitLists(m) {
  const W = (m.id === "unit1" && typeof UNIT1_WORDS !== "undefined") ? UNIT1_WORDS
    : (m.id === "unit2" && typeof UNIT2_WORDS !== "undefined") ? UNIT2_WORDS
    : (m.id === "unit4" && typeof UNIT4_WORDS !== "undefined") ? UNIT4_WORDS
    : (m.id === "unit5" && typeof UNIT5_WORDS !== "undefined") ? UNIT5_WORDS
    : (m.id === "unit6" && typeof UNIT6_WORDS !== "undefined") ? UNIT6_WORDS : null;
  if (W && W.length) {
    m.words = W.map(function (w) {
      return { en: w.en, pos: w.pos || "", zh: w.zh || "", core: !!w.core, fromDict: false, audio: {} };
    });
  }
  const P = (m.id === "unit1" && typeof UNIT1_PHRASES !== "undefined") ? UNIT1_PHRASES
    : (m.id === "unit2" && typeof UNIT2_PHRASES !== "undefined") ? UNIT2_PHRASES
    : (m.id === "unit4" && typeof UNIT4_PHRASES !== "undefined") ? UNIT4_PHRASES
    : (m.id === "unit5" && typeof UNIT5_PHRASES !== "undefined") ? UNIT5_PHRASES
    : (m.id === "unit6" && typeof UNIT6_PHRASES !== "undefined") ? UNIT6_PHRASES : null;
  if (P && P.length) {
    m.phrases = P.map(function (p) {
      return { en: p.en, zh: p.zh, ex: "", social: !!p.social };
    });
    /* 给短语补一条课文原句，方便听例句 */
    m.phrases.forEach(function (ph) {
      const low = ph.en.toLowerCase();
      const hit = (m.sentences || []).find(function (s) { return s.toLowerCase().indexOf(low) >= 0; });
      if (hit) ph.ex = hit;
    });
  }
  /* 短语朗读音频（若有）挂到短语上，供「听短语」与短语页播放 */
  if (typeof PHRASE_AUDIO !== "undefined" && PHRASE_AUDIO[m.id]) {
    const pam = PHRASE_AUDIO[m.id];
    (m.phrases || []).forEach(function (ph) {
      const url = pam[ph.en];
      if (url) { ph.audio = ph.audio || {}; if (!ph.audio.word) ph.audio.word = url; ph.hasRealAudio = true; }
    });
  }
  return m;
}
/* 把"随程序发布"的图片/音频按文件名挂到模型上 */
function attachBundledMedia(m, meta) {
  if (!m || !meta) return m;
  const d = meta.audioDir || "";
  /* 1) 整段原声 */
  const segs = (meta.segments || []).map(function (name, i) {
    return { name: name, size: 0, url: d + name + "?v=" + AUDIO_VER, key: "" };
  });
  /* 2) 单词音频：<词>_朗读.mp3 等 */
  const words = meta.words || {};
  const wordItems = [];
  Object.keys(words).forEach(function (w) {
    (words[w] || []).forEach(function (kind) {
      wordItems.push({ name: w + "_" + kind + ".mp3", size: 0, url: d + w + "_" + kind + ".mp3?v=" + AUDIO_VER, key: "" });
    });
  });
  applyMediaToModel(m, [], segs.concat(wordItems));
  /* 3) 页面图：按章节绑页 */
  const pageDir = meta.pageDir || "";
  const prefix = meta.pagePrefix || "";
  const pageMap = meta.sectionPages || ((typeof UNIT4_SECTION_PAGES !== "undefined") ? UNIT4_SECTION_PAGES : {});
  const pageUrl = function (n) {
    if (!n || n < 1) return "";
    const pad = (n < 10 ? "0" : "") + n;
    return pageDir + prefix + pad + ".jpg";
  };
  m.scenePages = m.scenePages || {};
  m.sectionImages = m.sectionImages || {};
  (m.unitText || []).forEach(function (sec, si) {
    const page = pageMap[sec.title] || (si + 1);
    const url = pageUrl(page);
    m.sectionImages[si] = url;
    m.scenePages["p" + ((page < 10 ? "0" : "") + page)] = url;
  });
  (m.scenes || []).forEach(function (sc, si) {
    const sec = (m.unitText || [])[si];
    const page = sec ? (pageMap[sec.title] || (si + 1)) : (si + 1);
    sc.pageImg = pageUrl(page);
    sc.hasImg = !!sc.pageImg;
    sc.page = "p" + ((page < 10 ? "0" : "") + page);
  });
  m.pagesOfUnit = (meta.pageCount || 12);
  return m;
}
/* 内置单元的"页面图候选页"：章节标题 → 页号 */
function unitSectionPage(secTitle, fallback) {
  const map = (typeof UNIT4_SECTION_PAGES !== "undefined") ? UNIT4_SECTION_PAGES : {};
  return map[secTitle] || fallback;
}

/* ---- 动态短语抽取 ----
   从课文句子里按搭配模式抽短语，让「上传任何单元都能出短语」，不再依赖死词典。
   抽取模式（按优先级）：
     动词 + doing        like reading / enjoy playing        → 「喜欢读书」
     动词 + 名词         play football / collect stamps      → 「踢足球」
     动词 + 介词 + 名词  listen to music / look at pictures  → 「听音乐」
     动词 + 名词 + 介词  make friends with ...
     形容词 + 名词       different hobbies / good friends
     固定介词短语        in the morning / at home
   只抽「在课文里出现 ≥1 次」且不是纯功能词的组合。 */
const PHRASE_VERBS = {
  like: "喜欢", love: "喜欢", enjoy: "享受", hate: "讨厌", finish: "完成",
  play: "玩；打（球）", collect: "收集", make: "制作", draw: "画", read: "读",
  sing: "唱", dance: "跳舞", swim: "游泳", cook: "做饭", run: "跑", jump: "跳",
  watch: "看", see: "看见", listen: "听", look: "看", eat: "吃", drink: "喝",
  have: "有", take: "拿", give: "给", get: "得到", go: "去", come: "来",
  do: "做", help: "帮助", keep: "保持", find: "找到", buy: "买", sell: "卖",
  speak: "说", talk: "交谈", tell: "告诉", write: "写", learn: "学习", study: "学习",
  ride: "骑", drive: "开（车）", fly: "飞", climb: "爬", clean: "打扫", wash: "洗"
};
const PHRASE_PREPS = {
  with: "和……一起", to: "向……", at: "在……", in: "在……里", on: "在……上面",
  for: "为……", of: "……的", from: "来自……", about: "关于……", into: "进入……",
  by: "通过……", up: "向上", down: "向下", out: "向外", off: "离开", back: "回"
};
/* doing 形式的动词 → 中文（like reading → 喜欢读书） */
/* 动词词形还原：likes→like、played→play、studied→study、stopped→stop */
function verbBase(w) {
  const s = String(w || "").toLowerCase();
  if (!s) return s;
  if (PHRASE_VERBS[s]) return s;
  if (/ies$/.test(s)) { const t = s.replace(/ies$/, "y"); if (PHRASE_VERBS[t]) return t; }
  if (/es$/.test(s)) { const t = s.replace(/es$/, ""); if (PHRASE_VERBS[t]) return t; }
  if (/s$/.test(s)) { const t = s.replace(/s$/, ""); if (PHRASE_VERBS[t]) return t; }
  if (/ed$/.test(s)) {
    const t1 = s.replace(/ed$/, ""), t2 = s.replace(/ed$/, "e"), t3 = s.replace(/ied$/, "y");
    if (PHRASE_VERBS[t3]) return t3;
    if (PHRASE_VERBS[t1]) return t1;
    if (PHRASE_VERBS[t2]) return t2;
  }
  return s;
}
function phraseZh(parts) {
  if (!Array.isArray(parts) || !parts.length) return "";
  const out = [];
  /* 逐词释义时，动词一律用原形释义，避免出现"喜欢(三单)"这种怪东西 */
  const cleanZh = function (zh) {
    return String(zh || "")
      .replace(/^[a-z]+\./, "")
      .replace(/\((三单|复数|过去式|ing形式|比较级|最高级)[^)]*\)/g, "")
      .replace(/（(三单|复数|过去式|ing形式|比较级|最高级)[^）]*）/g, "")
      .split(/[；;，,]/)[0]
      .trim();
  };
  parts.forEach(function (raw) {
    const w = String(raw || "").toLowerCase();
    if (!w) return;
    /* 动词 -ing 还原 */
    let base = w;
    if (/ing$/.test(w) && w.length > 4) {
      base = w.replace(/ing$/, "");
      if (/([b-df-hj-np-tv-z])\1$/.test(base)) base = base.slice(0, -1);
      if (base === "mak" || base === "writ" || base === "danc" || base === "rid" || base === "hav") base += "e";
    }
    const vb = verbBase(w);
    if (PHRASE_VERBS[vb]) { out.push(cleanZh(PHRASE_VERBS[vb])); return; }
    if (PHRASE_VERBS[base]) { out.push(cleanZh(PHRASE_VERBS[base])); return; }
    if (PHRASE_PREPS[w]) { out.push(PHRASE_PREPS[w]); return; }
    const zh = dictZh(w) || dictZh(verbBase(w)) || "";
    if (zh) out.push(cleanZh(zh));
  });
  return out.join("");
}
function extractPhrases(sentences) {
  const out = [];
  const seen = {};
  /* 功能词：不能单独当搭配的核心内容词 */
  const FN = /^(a|an|the|is|am|are|was|were|be|been|being|very|too|so|and|or|but|i|you|he|she|it|we|they|my|your|his|her|its|our|their|this|that|these|those|can|will|would|do|does|did|not|no|of|to|in|on|at|for|with|from|by|as|if|then|than|also|all|some|any|many|much|more|most|one|two|three|there|here|what|how|why|who|where|when|she|he)$/i;
  const isFn = function (w) { return FN.test(String(w || "")); };
  /* 代词/物主词：不能当搭配的宾语（like it / have my → 无意义） */
  const isPro = /^(me|him|her|them|us|you|it|my|your|his|its|our|their)$/i;
  const add = function (parts) {
    if (!parts || parts.length < 2) return;
    /* 动词统一成原形：likes reading → like reading（短语表里不该出现三单） */
    const norm = parts.map(function (t, idx) {
      if (idx === 0 && PHRASE_VERBS[t.toLowerCase()] === undefined) {
        const vb = verbBase(t);
        if (PHRASE_VERBS[vb]) return vb;
      }
      return t;
    });
    const low = norm.map(function (p) { return String(p).toLowerCase(); });
    /* 首词不能是冠词；末词不能是纯功能词或代词 */
    if (/^(a|an|the)$/.test(low[0])) return;
    if (isPro.test(low[low.length - 1])) return;
    if (isFn(low[low.length - 1]) && !PHRASE_PREPS[low[low.length - 1]]) return;
    /* 至少一个实义内容词 */
    const contentN = low.filter(function (w) { return !isFn(w) && w.length >= 2; }).length;
    if (contentN < 1) return;
    if (low.some(function (w) { return w.length < 2; })) return;
    const en = norm.join(" ");
    const key = en.toLowerCase();
    if (seen[key] || key.length > 28) return;
    seen[key] = 1;
    out.push({ en: en, parts: norm.slice() });
  };
  (sentences || []).forEach(function (sent) {
    const toks = wordTokens(sent);
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i].toLowerCase();
      /* 动词要还原三单/过去式：likes→like、played→play，否则 PHRASE_VERBS 查不到 */
      const wBase = verbBase(w);
      const isVerb = !!PHRASE_VERBS[wBase];
      const w2 = (toks[i + 1] || "").toLowerCase();
      const w3 = (toks[i + 2] || "").toLowerCase();
      const isGerund = /ing$/.test(w2) && w2.length > 5;
      const isNounish = w2 && w2.length >= 3 && !isFn(w2) && !isPro.test(w2);
      /* ① 动词 + doing（like reading / enjoy playing）——最高优先，教学价值最大 */
      if (isVerb && isGerund && !isFn(w2)) { add([toks[i], toks[i + 1]]); continue; }
      /* ② 动词 + 介词 + 名词（listen to music / look at pictures） */
      if (isVerb && PHRASE_PREPS[w2] && w3 && isNounish3(w3)) { add([toks[i], toks[i + 1], toks[i + 2]]); continue; }
      /* ③ 动词 + 名词（play football / collect stamps / make models） */
      if (isVerb && isNounish && !PHRASE_PREPS[w2]) { add([toks[i], toks[i + 1]]); continue; }
      /* ④ 形容词 + 名词（different hobbies / good friends） */
      const posW = dictPos(w);
      if (posW && /^adj/.test(posW) && isNounish && !/ing$/.test(w2)) { add([toks[i], toks[i + 1]]); continue; }
      /* ⑤ 介词短语（in the morning / at school / after school）——只在"介词+名词"够干净时抽 */
      if (PHRASE_PREPS[w] && w2 && w2 !== "the" && !isFn(w2) && !isPro.test(w2)) {
        /* at picture / from different 这种抽出来没意义的，要求名词不是形容词、且整串在词典里或像常见搭配 */
        const posN = dictPos(w2);
        if (!(posN && /^adj/.test(posN))) add([toks[i], toks[i + 1]]);
      }
    }
  });
  function isNounish3(w) { return w && w.length >= 3 && !isFn(w) && !isPro.test(w); }
  /* 弱搭配过滤：many/much/some 这类量词 + 名词，抽出来没有教学价值 */
  const WEAK_HEAD = /^(many|much|some|any|all|more|most|few|little|have|has|had|be|is|are|was|were)$/i;
  const filtered0 = out.filter(function (p) {
    const first = p.en.split(" ")[0];
    /* "have different" 这种：have 后跟形容词，不是真搭配 */
    if (/^(have|has|had)$/i.test(first)) {
      const second = (p.en.split(" ")[1] || "");
      const pos2 = dictPos(second.toLowerCase());
      if (pos2 && /^adj/.test(pos2)) return false;
    }
    return !WEAK_HEAD.test(first);
  });
  /* 去掉被更长搭配完全包含的短搭配 */
  const filtered = filtered0.filter(function (p) {
    return !filtered0.some(function (q) {
      return q !== p && (" " + q.en.toLowerCase() + " ").indexOf(" " + p.en.toLowerCase() + " ") >= 0;
    });
  });
  return filtered.slice(0, 40);
}

/* ================= 自定义课文解析 ================= */
const IRREG = {
  has: "have", was: "be", were: "be", ate: "eat", went: "go", came: "come", made: "make",
  gave: "give", felt: "feel", said: "say", told: "tell", got: "get", took: "take", saw: "see",
  ran: "run", sat: "sit", flew: "fly", sang: "sing", bought: "buy", taught: "teach",
  lost: "lose", left: "leave", kept: "keep", met: "meet", drank: "drink", drew: "draw",
  drove: "drive", rode: "ride", wore: "wear", won: "win", slept: "sleep", built: "build",
  thought: "think", knew: "know", found: "find", children: "child", people: "person",
  feet: "foot", teeth: "tooth", men: "man", women: "woman", better: "good", best: "good",
  worse: "bad", worst: "bad", mice: "mouse", knives: "knife", leaves: "leaf", writes: "write",
  does: "do", goes: "go", watches: "watch", finishes: "finish", carries: "carry", flies: "fly",
  studies: "study", tries: "try", cries: "cry", hobbies: "hobby", stories: "story",
  babies: "baby", cities: "city", families: "family", parties: "party", wishes: "wish",
  matches: "match", boxes: "box", classes: "class", dresses: "dress", heroes: "hero"
};

/* ---- 粘连词修复：PDF/OCR 抽出的文字常常丢掉词间空格 ----
   如 "aboutbestfriends" / "listentoeachother"。用词典做最长匹配切分，
   只在"整串不是词典词、但能完整切成多个词典词"时才改写，避免误伤正常单词。 */
const GLUE_EXTRA = {
  tutu: 1, duoduo: 1, sally: 1, mia: 1, momo: 1, wenwen: 1, xiaojun: 1, amy: 1, sam: 1,
  lingling: 1, daming: 1, fangfang: 1, tom: 1, jack: 1
};
function glueSplit(w) {
  const low = w.toLowerCase();
  if (low.length < 6) return null;
  if (DICT[low] || GLUE_EXTRA[low]) return null;
  if (low.indexOf("'") >= 0 || low.indexOf("-") >= 0) return null;
  const memo = {};
  const maxLen = 13;
  function walk(i) {
    if (i === low.length) return [];
    if (memo[i] !== undefined) return memo[i];
    let best = null;
    for (let len = Math.min(maxLen, low.length - i); len >= 1; len--) {
      const piece = low.substr(i, len);
      const okWord = (DICT[piece] && piece.length >= 2) || GLUE_EXTRA[piece] ||
                     (piece.length === 1 && (piece === "a" || piece === "i"));
      if (!okWord) continue;
      const rest = walk(i + len);
      if (rest) { best = [piece].concat(rest); break; }
    }
    memo[i] = best;
    return best;
  }
  let parts = walk(0);
  if (!parts) {
    /* 兜底：允许其中一段是"词典里没有的生词"（如 friendships），
       只要至少两段能在词典里查到，就认为这串是粘连词 */
    const memo2 = {};
    function walk2(i, unknownUsed) {
      if (i === low.length) return [];
      const key = i + ":" + (unknownUsed ? 1 : 0);
      if (memo2[key] !== undefined) return memo2[key];
      let best = null;
      for (let len = Math.min(maxLen, low.length - i); len >= 2; len--) {
        const piece = low.substr(i, len);
        const known = !!DICT[piece] || !!GLUE_EXTRA[piece];
        if (!known && unknownUsed) continue;
        if (!known && len < 4) continue;
        const rest = walk2(i + len, unknownUsed || !known);
        if (rest) { best = [piece].concat(rest); break; }
      }
      memo2[key] = best;
      return best;
    }
    const loose = walk2(0, false);
    if (loose && loose.length >= 2) {
      /* 至少要有一段是真实单词，且生词段不超过半数 */
      const knownN = loose.filter(function (x) { return DICT[x] || GLUE_EXTRA[x]; }).length;
      if (knownN >= 2 && knownN >= loose.length - 1) parts = loose;
    }
  }
  if (!parts || parts.length < 2) return null;
  return parts;
}
/* 只判断能否被完整切成多个词典词（不做兜底），用于过滤粘连残渣 */
function glueParts(w) {
  const low = String(w).toLowerCase();
  if (low.length < 4) return null;
  const memo = {};
  function walk(i) {
    if (i === low.length) return [];
    if (memo[i] !== undefined) return memo[i];
    let best = null;
    for (let len = Math.min(13, low.length - i); len >= 1; len--) {
      const p = low.substr(i, len);
      if (!((DICT[p] && p.length >= 2) || GLUE_EXTRA[p] || (p.length === 1 && (p === "a" || p === "i")))) continue;
      const rest = walk(i + len);
      if (rest) { best = [p].concat(rest); break; }
    }
    memo[i] = best;
    return best;
  }
  const parts = walk(0);
  return (parts && parts.length >= 2) ? parts : null;
}
/* 把一段已断句的文本里的粘连词拆开（保留原有大小写风格按小写输出） */
function unglueText(s) {
  if (!s) return s;
  return String(s).replace(/[A-Za-z]{6,}/g, function (w) {
    const parts = glueSplit(w);
    return parts ? parts.join(" ") : w;
  });
}

function wordTokens(s) { return (String(s).match(/[A-Za-z][A-Za-z'-]*/g) || []); }

function lemma(w) {
  const x = w.toLowerCase();
  if (DICT[x]) return x;
  if (IRREG[x] && DICT[IRREG[x]]) return IRREG[x];
  const tries = [];
  let m;
  m = x.match(/ies$/); if (m) tries.push(x.slice(0, -3) + "y");
  m = x.match(/ves$/); if (m) { tries.push(x.slice(0, -3) + "f"); tries.push(x.slice(0, -3) + "fe"); }
  m = x.match(/([sxz]|ch|sh)es$/); if (m) tries.push(x.slice(0, -2));
  if (/s$/.test(x) && !/ss$/.test(x)) tries.push(x.slice(0, -1));
  if (/ing$/.test(x)) {
    const st = x.slice(0, -3);
    tries.push(st, st + "e");
    if (/([b-df-hj-np-tv-z])\1$/.test(st)) tries.push(st.slice(0, -1));
  }
  if (/ed$/.test(x)) {
    const st = x.slice(0, -2);
    tries.push(st, st + "e", st + "d");
    if (/([b-df-hj-np-tv-z])\1$/.test(st)) tries.push(st.slice(0, -1));
  }
  if (/d$/.test(x) && !/ed$/.test(x)) tries.push(x.slice(0, -1));
  for (let i = 0; i < tries.length; i++) {
    if (tries[i] && DICT[tries[i]]) return tries[i];
  }
  return null;
}

function splitParagraphs(text) {
  const t = stripMarkup(String(text)).replace(/\r\n?/g, "\n").trim();
  if (!t) return [];
  if (/\n\s*\n/.test(t)) return t.split(/\n\s*\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
  /* 只有单换行时，行尾多半是硬折行（PDF/抄写常见）：
     把不以句末标点结尾的行与下一行接起来，避免行尾单词被粘成一个假词 */
  const lines = t.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
  const paras = [];
  let buf = "";
  lines.forEach(function (ln) {
    buf = buf ? (buf + " " + ln) : ln;
    /* 以句末标点收尾（且引号已闭合）才认为一段结束 */
    if (/[.!?。！？]["'”’)\]]?$/.test(buf)) { paras.push(buf); buf = ""; }
  });
  if (buf) paras.push(buf);
  return paras;
}
/* 清掉 markdown / 课本排版残留：标题井号、粗体星号、引用符号、列表符、
   页码、连续的空白与全角空格。家长直接粘 md/docx 时这些标记会污染句子，
   导致课文显示成 "*Mum** The dress…" 这种样子，也让原声对不上。 */
function stripMarkup(text) {
  let t = String(text == null ? "" : text);
  /* 课本对话行的粗体说话人（**Mum**　The dress…）先还原成 "Mum: The dress…"，
     否则去掉星号后会变成 "Mum The dress…"，既认不出说话人，也没法和原声对齐。 */
  t = t.replace(/\*\*\s*([A-Z][A-Za-z]{1,15}(?:\s*(?:&|and)\s*[A-Z][A-Za-z]{1,15})?)\s*\*\*[ \u3000]*/g, "$1: ");
  /* 图片/表格/分隔线整行丢掉 */
  t = t.replace(/^[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*$/gm, "");
  /* 中文图注（[图片：五个孩子围坐讨论]）整行丢掉：
     它们不是课文句子，留在课文里会被当成一行"文字"却没有对应音频。 */
  t = t.replace(/^[ \t]*[\[【][^\]】]*(图片|插图|图|示意图)[^\]】]*[\]】][ \t]*$/gm, "");
  /* 文档级说明（扫描件说明、页码说明、"本文档由…"）整行丢掉 */
  t = t.replace(/^[ \t]*(本文档|原文件|插图以|对应原|全文完)[^\n]*$/gm, "");
  /* 课本封面标题行（外研社五年级上册 Unit 4 A better me）不是课文正文 */
  t = t.replace(/^[ \t]*外研社[^\n]{0,40}(年级|Unit\s*\d)[^\n]*$/gm, "");
  t = t.replace(/^[ \t]*\|?[-: ]{3,}\|?[ \t]*$/gm, "");
  t = t.replace(/^[ \t]*[-=_*]{3,}[ \t]*$/gm, "");
  /* 引用块、标题、列表前缀 */
  t = t.replace(/^ {0,3}>[ \t]?/gm, "");
  t = t.replace(/^ {0,3}#{1,6}[ \t]*/gm, "");
  t = t.replace(/^ {0,3}[-*+][ \t]+/gm, "");
  t = t.replace(/^ {0,3}\d+[.)][ \t]+/gm, "");
  /* 粗体/斜体/行内代码/链接 */
  t = t.replace(/\*\*([^*]*)\*\*/g, "$1");
  t = t.replace(/__([^_]*)__/g, "$1");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2");
  t = t.replace(/(^|[^_])_([^_\n]+)_/g, "$1$2");
  t = t.replace(/`([^`]*)`/g, "$1");
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  /* 零散的星号（未闭合的粗体标记残留） */
  t = t.replace(/^[ \t]*\*+[ \t]*/gm, "");
  t = t.replace(/[ \t]*\*+[ \t]*$/gm, "");
  t = t.replace(/\*{2,}/g, "");
  /* 行内多余星号 */
  t = t.replace(/(^|\s)\*+(\S)/g, "$1$2");
  /* 中文标签前缀（"重点句式：" "看图说话：" …）去掉，只留英文正文。
     课本 md 里这类中文小标题会粘到英文句子前面，变成
     "重点句式： Don't throw it away."——既不美观，也没法和原声对上。 */
  t = t.replace(/(^|\n)[ \t]*[\u4e00-\u9fff][^A-Za-z\n]*?[：:][ \t]*/g, "$1");
  /* 页眉/页脚标记整行或整段去掉：`（课本 P14）`、`（续）`、`(P19)`、
     `Page 14`、"全文完"之类。它们会粘到正文末尾（"Students from Class 502
     Speed up（续）（课本 P19）"），既读不出来也对不上原声。 */
  t = t.replace(/[（(]\s*课本\s*P?\d+[^）)]*[）)]/g, " ");
  t = t.replace(/[（(]\s*(续|上接|下转|全文完)[^）)]*[）)]/g, " ");
  t = t.replace(/[（(]\s*(?:pp?\.?\s*)?P\d+(?:\s*[-–~]\s*P?\d+)?\s*[）)]/gi, " ");
  t = t.replace(/\bPage\s*\d+(\s*[-–~]\s*\d+)?/gi, " ");
  t = t.replace(/^[ \t]*[-—–]*[ \t]*全文完[ \t]*[-—–]*[ \t]*$/gm, "");
  /* 清掉 emoji 与各种图形符号（课本 md 里的天气图标 ☀️🌧️ 等）。
     这些字符会跟着课文显示出来，还会被朗读引擎读成怪音。 */
  t = t.replace(/[\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200D]/g, "");
  try { t = t.replace(/[\u{1F000}-\u{1FAFF}]/gu, ""); } catch (e) { }
  /* 剥掉行首题号（"1 Think and answer." → "Think and answer."），
     否则下面的"指令语识别"认不出来，练习题会被当成课文去配原声。 */
  t = t.replace(/^[ \t]*\d{1,2}[ \t]+(?=[A-Za-z])/gm, "");
  /* 全角空格、制表符 → 普通空格；压掉多余空白 */
  t = t.replace(/[\u3000\u00a0\t]+/g, " ");
  t = t.replace(/[ ]{2,}/g, " ");
  return t;
}
/* 练习题行：不是"读出来的课文"，不该出现在课文朗读里，也不该配原声。
   - 有填空横线（______）
   - 有选项斜杠（swimming / running）
   - 括号里给了提示词（take off, caps） */
function isExerciseLine(s) {
  const t = String(s || "");
  if (/_{2,}/.test(t)) return true;
  if (/\s\/\s/.test(t)) return true;
  if (/[（(][a-z][^）)]*[）)]\s*$/.test(t)) return true;
  return false;
}
/* 是否"能朗读的英文句子"：含字母、且中文占比不高。
   纯中文标题/说明不该进朗读列表，也不该参与原声对齐。 */
const NON_SPEECH_HEADING = /^(start\s*up|speed\s*up|fuel\s*up|hit\s*it\s*big|wrap\s*up|in\s+focus|get\s+ready|warm\s*up|let'?s\s+explore|let'?s\s+read|story\s*time|read\s+and\s+(answer|write|choose|match)|listen\s+and\s+(chant|choose|write|number|tick)|look\s+and\s+(find|read)|think\s+and\s+answer|work\s+in\s+(pairs|groups)|activity\s*\d*|check\s*it|play\s+to\s+win|make\s+your|read\s+again)\b/i;
function isSpeakableLine(s) {
  const t = String(s || "").trim();
  if (!/[A-Za-z]/.test(t)) return false;
  const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (!latin) return false;
  /* 中文字符超过英文字母一半，说明这是中文说明而不是英文课文 */
  if (cjk > latin * 0.5) return false;
  /* 教材版块标题/活动指令不是课文句子，读出来没意义 */
  if (NON_SPEECH_HEADING.test(t)) return false;
  /* 练习题（填空/选项/提示词）不是朗读文本 */
  if (isExerciseLine(t)) return false;
  if (t.length < 3) return false;
  return true;
}
function cleanSentence(s) {
  const t = stripMarkup(s).replace(/^\s*(\d+[.、)]|[a-zA-Z][.、)])\s*/, "").replace(/\s+/g, " ").trim();
  return t;
}
function splitSentences(para) {
  const parts = para
    .replace(/([.!?。！？])(\s+|$)/g, "$1\u0001")
    .split("\u0001")
    .map(cleanSentence)
    .filter(function (s) { return s.length > 1; });
  return parts;
}
function parseText(text) {
  const paras = splitParagraphs(text).map(unglueText);
  const sentences = [];
  paras.forEach(function (p) { splitSentences(p).forEach(function (s) { sentences.push(s); }); });
  return { paragraphs: paras, sentences: sentences };
}

function isContentPos(pos) { return /^(n|v|adj|adv)/.test(pos || ""); }
/* DICT 值格式："词性.中文"，如 "n.苹果"、"v./n.祝愿；希望" */
function dictPos(word) {
  const v = DICT[word];
  if (!v) return "";
  const m = v.match(/^([a-z]+(?:\.\/[a-z]+)*)\./);
  return m ? m[1] : "";
}
function dictZh(word) {
  const v = DICT[word];
  if (!v) return "";
  const m = v.match(/^([a-z]+(?:\.\/[a-z]+)*)\.(.+)$/);
  return m ? m[2] : v;
}

function buildCustom(rawText, title) {
  const parsed = parseText(rawText);
  const freq = {};
  const unknowns = {};
  parsed.sentences.forEach(function (s) {
    wordTokens(s).forEach(function (w) {
      if (w.length < 2) return;
      const low = w.toLowerCase();
      const base = lemma(w) || low;
      if (DICT[base]) { freq[base] = (freq[base] || 0) + 1; }
      else if (/^[a-z'-]{2,}$/.test(low)) { unknowns[low] = (unknowns[low] || 0) + 1; }
    });
  });
  const words = Object.keys(freq).sort(function (a, b) {
    return freq[b] - freq[a] || a.localeCompare(b);
  }).map(function (w) {
    return { en: w, pos: dictPos(w), zh: dictZh(w), core: false, fromDict: true };
  });
  /* 生词本只收"真正要背的英文词"：
     - 出现 2 次以上，或本身长得像正常英文词；
     - 排除人名/招牌词（tutu、duoduo…）、没有元音的词、超长粘连残渣；
     - 排除粘连串（含连续 3 个以上辅音且不是常见词尾的怪词）。 */
  const unkList = Object.keys(unknowns)
    .filter(function (w) {
      if (GLUE_EXTRA[w]) return false;
      if (!/[aeiouy]/.test(w)) return false;
      if (w.length > 11) return false;
      if (w.length < 3) return false;
      if (/^(.)\1+$/.test(w)) return false;
      /* 能被完整拆成多个词典词的，一定是粘连残渣 */
      if (glueParts(w)) return false;
      const n = unknowns[w];
      if (n < 2 && w.length > 9) return false;
      return true;
    })
    .sort(function (a, b) {
      return unknowns[b] - unknowns[a] || a.localeCompare(b);
    })
    .slice(0, 40)
    .map(function (w) { return { en: w, count: unknowns[w] }; });

  /* 短语识别：两条路一起走，保证任何单元的课文都能抽出短语
     （1）词典匹配：命中 PHRASE_DICT 的经典搭配，释义现成；
     （2）动态抽取：从课文里按"动词 + 宾语 / 动词 + 介词 / 形容词 + 名词"等
         常见搭配模式自动抽，覆盖词典里没有的单元（如 Unit 2 的 like reading、
         play football、collect stamps）。 */
  const lowText = rawText.toLowerCase();
  const phrases = [];
  const phSeen = {};
  const pushPhrase = function (en, zh, social) {
    const key = en.toLowerCase().replace(/\s+/g, " ").trim();
    if (!key || phSeen[key]) return;
    phSeen[key] = 1;
    phrases.push({ en: en.replace(/\s+/g, " ").trim(), zh: zh || "", ex: "", social: !!social });
  };
  Object.keys(PHRASE_DICT).forEach(function (p) {
    const re = new RegExp("(^|[^a-z])" + p.replace(/ /g, "\\s+") + "([^a-z]|$)", "i");
    if (re.test(lowText)) pushPhrase(p, PHRASE_DICT[p], false);
  });
  /* 动态抽取的候选搭配 */
  extractPhrases(parsed.sentences).forEach(function (c) {
    pushPhrase(c.en, phraseZh(c.parts), false);
  });
  phrases.forEach(function (ph) {
    for (let i = 0; i < parsed.sentences.length; i++) {
      if (parsed.sentences[i].toLowerCase().indexOf(ph.en.toLowerCase()) >= 0) { ph.ex = parsed.sentences[i]; break; }
    }
  });
  /* 抽出来的短语如果词典里没释义，就用「逐词释义拼起来」兜底，避免出现空中文 */
  phrases.forEach(function (ph) {
    if (!ph.zh) ph.zh = phraseZh(ph.en.split(/\s+/)) || "（未收录，可自行补充）";
  });

  /* 句式识别 */
  const patterns = [];
  PATTERN_RULES.forEach(function (rule) {
    const sents = [];
    parsed.sentences.forEach(function (s) {
      if (sents.length < 5 && rule.re.test(s)) sents.push(s);
    });
    if (sents.length) patterns.push({ name: rule.name, zh: rule.note, note: "", examples: sents.map(function (s) { return { en: s, zh: "" }; }) });
  });

  const id = "custom-" + Date.now();
  const meanings = loadJSON(K_CUSTOM + ".meanings." + id, {});

  /* 上传课程与内置课程使用同一套字段，才能被各板块完整渲染 */
  const unitText = buildCustomUnitText(parsed, title);
  const zhMap = {};
  unitText.forEach(function (sec) {
    sec.lines.forEach(function (l) { if (l.zh) zhMap[l.en] = l.zh; });
  });

  const model = {
    kind: "custom",
    id: id,
    title: title || "我的课文",
    rawText: rawText,
    paragraphs: parsed.paragraphs,
    sentences: parsed.sentences,
    words: words,
    unknowns: unkList,
    phrases: phrases,
    patterns: patterns,
    meanings: meanings,
    grammarPoints: [],
    grammarQs: [],
    listenSents: parsed.sentences.filter(function (s) {
      const wc = wordTokens(s).length;
      return wc >= 4 && wc <= 16;
    }).slice(0, 24),
    reorderSents: parsed.sentences.filter(function (s) {
      const wc = wordTokens(s).length;
      return wc >= 4 && wc <= 9;
    }).slice(0, 30),
    passages: [],
    /* 以下字段让自定义课程也能渲染课文分板块 / 听力 / 判断 / 写作 / 口语 */
    unitText: unitText,
    storyEvents: [],
    storyTF: [],
    writeTasks: [],
    speakTask: { title: "说一说这一课", tip: "先跟着读，再试着自己说一遍。", frames: [] },
    tracks: [],
    scenes: [],
    scenePages: {},
    sectionImages: {},
    speakers: {},
    zhMap: zhMap
  };
  model.grammarQs = genGrammarCustom(model);
  model.passages = buildCustomPassages(model);
  model.storyEvents = buildCustomStoryEvents(parsed);
  model.storyTF = buildCustomStoryTF(parsed);
  model.writeTasks = buildCustomWriteTasks(parsed);
  model.speakTask = buildCustomSpeakTask(parsed, words);
  model.scenes = buildCustomScenes(parsed, unitText);
  model.speakers = detectSpeakers(parsed, unkList.reduce(function (a, u) { a[u.en] = u.count; return a; }, {})) || {};
  return model;
}

/* ---- 把课文切成学习板块（与内置 UNIT_TEXT 同构） ---- */
function buildCustomUnitText(parsed, title) {
  const secs = [];
  const allSents = [];
  parsed.paragraphs.forEach(function (p) {
    splitSentences(p).forEach(function (s) { allSents.push(s); });
  });
  if (!allSents.length) parsed.sentences.forEach(function (s) { allSents.push(s); });
  const n = allSents.length;
  if (!n) return secs;

  /* 优先按课本章节切：教材 md 里每个版块都有醒目标题
     （Start up / Speed up / Fuel up / Hit it big / Wrap up / Let's explore）。
     按它切，板块就和课本页一一对应，也和配套音频的分段一致——
     这是"课文和原声对不上"的根因：以前一律均分成"第 N 部分"，
     把封面、目录、练习题都混进了课文板块。 */
  const sections = splitByChapter(parsed.paragraphs);
  if (sections.length >= 2) {
    sections.forEach(function (sec, gi) {
      const lines = [];
      const rawLines = [];
      /* 按"原文段落"分组：一个 md 段落 = 课文里的一段，
         朗读也按段来（成段语音），不再一句一个按钮。 */
      const paras = [];
      sec.paras.forEach(function (p) {
        const paraLines = [];
        splitSentences(p).forEach(function (s) {
          if (!s) return;
          rawLines.push(s);
          /* 练习题（填空/选项）不放进"课文"里：它们不是读出来的内容，
             留着只会让文字和音频对不上。 */
          if (isExerciseLine(s)) return;
          if (!(isSpeakableLine(s) || /[\u4e00-\u9fff]/.test(s))) return;
          const line = { en: s, zh: "" };
          lines.push(line);
          paraLines.push(line);
        });
        if (paraLines.length) paras.push(paraLines);
      });
      /* 保底：整节都被过滤掉时，退回原始句子，避免出现空板块 */
      if (!lines.length && rawLines.length) {
        rawLines.forEach(function (s) { lines.push({ en: s, zh: "" }); });
        paras.length = 0;
        paras.push(lines.slice());
      }
      if (!lines.length) return;
      secs.push({
        icon: CH_SEC_ICON[gi % CH_SEC_ICON.length],
        title: sec.name,
        lines: lines,
        paras: paras
      });
    });
    if (secs.length >= 2) return secs;
    secs.length = 0;
  }

  /* 兜底：没有可识别的章节标题时，按句子数均分 */
  let per = 4;
  if (n <= 6) per = Math.max(2, Math.ceil(n / 3));
  let groups = [];
  if (n <= 8) {
    let cur = [];
    parsed.paragraphs.forEach(function (p) {
      const ss = splitSentences(p);
      if (!ss.length) return;
      cur = cur.concat(ss);
      if (cur.length >= 3) { groups.push(cur); cur = []; }
    });
    if (cur.length) groups.push(cur);
    if (groups.length <= 1 && n > 3) {
      groups = [];
      const k = Math.ceil(n / 3);
      for (let i = 0; i < n; i += k) groups.push(allSents.slice(i, i + k));
    }
  } else {
    per = Math.min(6, Math.max(4, Math.ceil(n / 12)));
    for (let i = 0; i < n; i += per) groups.push(allSents.slice(i, i + per));
  }
  if (groups.length === 1 && groups[0].length > 4) {
    const arr = groups[0], k = Math.ceil(arr.length / 3);
    groups = [];
    for (let i = 0; i < arr.length; i += k) groups.push(arr.slice(i, i + k));
  }
  const MAX_SECS = 12;
  if (groups.length > MAX_SECS) {
    const flat = [];
    groups.forEach(function (g) { g.forEach(function (x) { flat.push(x); }); });
    const per2 = Math.max(4, Math.ceil(flat.length / 16));
    groups = [];
    for (let i = 0; i < flat.length; i += per2) groups.push(flat.slice(i, i + per2));
  }
  groups.forEach(function (sents, gi) {
    secs.push({
      icon: ["📖", "📗", "📘", "📙"][gi % 4],
      title: (groups.length === 1 ? "课文" : "第 " + (gi + 1) + " 部分"),
      lines: sents.map(function (s) { return { en: s, zh: "" }; })
    });
  });
  return secs;
}
const CH_SEC_ICON = ["📖", "📗", "📘", "📙", "📕", "📔"];
/* 教材章节标题 → 中文名（供板块标题显示） */
const CH_NAME = {
  "start up": "Start up · 故事",
  "speed up": "Speed up · 短文",
  "fuel up": "Fuel up · 韵诗/听力",
  "hit it big": "Hit it big · 拓展",
  "wrap up": "Wrap up · 复习",
  "let's explore": "Let's explore · 拓展阅读",
  "lets explore": "Let's explore · 拓展阅读",
  "get ready": "Get ready · 热身",
  "in focus": "In focus · 重点句式",
  "warm up": "Warm up · 热身"
};
/* 判断一行是不是教材版块标题 */
function chapterOf(line) {
  const t = stripMarkup(String(line || "")).replace(/\s+/g, " ").trim();
  if (!t || t.length > 48) return null;
  const low = t.toLowerCase().replace(/[：:·].*$/, "").trim();
  const order = ["start up", "speed up", "fuel up", "hit it big", "wrap up", "let's explore",
                 "lets explore", "get ready", "in focus", "warm up"];
  for (let i = 0; i < order.length; i++) {
    const k = order[i];
    if (low === k || low.indexOf(k) === 0) {
      /* 允许 "Fuel up（续）（课本 P21）" 这类后缀 */
      if (low.length <= k.length + 14) return { key: k, name: CH_NAME[k] || k };
    }
  }
  return null;
}
/* 按章节标题把段落分组；返回 [{name, paras:[]}] */
function splitByChapter(paragraphs) {
  const out = [];
  let cur = null;
  (paragraphs || []).forEach(function (p) {
    const ch = chapterOf(p);
    if (ch) {
      cur = { name: ch.name, paras: [] };
      out.push(cur);
      return;
    }
    if (!cur) { cur = { name: "课文", paras: [] }; out.push(cur); }
    cur.paras.push(p);
  });
  /* 只保留"有正文句子"的章节；同名章节合并（Fuel up 常见两页） */
  const merged = [];
  const byName = {};
  out.forEach(function (s) {
    const has = s.paras.some(function (p) { return splitSentences(p).some(isSpeakableLine); });
    if (!has) return;
    if (byName[s.name]) { byName[s.name].paras = byName[s.name].paras.concat(s.paras); return; }
    byName[s.name] = s;
    merged.push(s);
  });
  return merged;
}

/* ---- 由课文句子生成情景剧场（每句一个取景，使用上传的页面图） ---- */
/* 从课文里认出"谁在说话"：形如 "Tutu: ..." / "Mum:" 的对话行，
   以及反复出现的人名（首字母大写、不是句首也不是常见词）。 */
function detectSpeakers(parsed, unknownNames) {
  const names = {};
  parsed.sentences.forEach(function (s) {
    const m = /^([A-Z][A-Za-z]{1,12}(?:\s*(?:&|and)\s*[A-Z][A-Za-z]{1,12})?)\s*:/.exec(s);
    if (m) {
      m[1].split(/\s*(?:&|and)\s*/).forEach(function (n) { if (n) names[n] = (names[n] || 0) + 1; });
    }
  });
  /* 没有冒号台词时（课本课文通常是叙述体，没有 "Tutu: ..." 这种格式），
     退而用「句子里反复出现的大写专有名词」当角色名。
     注意：unknownNames 的键是小写（来自 unknowns 统计），这里要先还原首字母大写，
     否则会被下面的 ^[A-Z][a-z]+$ 规则全部滤掉——那正是 Unit 2 一个角色都认不出来的原因。 */
  if (!Object.keys(names).length) {
    /* 课本课文是叙述体（"Duoduo likes reading books."），人名几乎总在句首，
       所以不能按"位置"判断，要按三件事判断：
         ① 首字母大写的单词；
         ② 出现 ≥1 次且不在常用词典里（GLUE_EXTRA 人名白名单优先认）；
         ③ 不是句首常见的功能词（Look / What / She / We / Hobbies 这些）。 */
    const SENT_START_STOP = /^(look|what|how|why|who|where|when|here|there|this|that|these|those|she|he|it|we|you|they|i|let|do|does|did|is|are|am|was|were|can|could|will|would|shall|should|may|might|must|and|but|or|so|then|now|yes|no|ok|oh|well|hobbies|hobby|friends|friend|unit|hi|hello|check|checkit|complete|completeit|read|write|listen|say|tick|match|fill|choose|answer|work|talk|ask|tell|circle|number|order|think|remember|lookat|activity|exercise|task|part|section|listenand|readand|lookand|workin|workwith)$/i;
    const proper = {};
    parsed.sentences.forEach(function (s) {
      wordTokens(s).forEach(function (w) {
        if (!/^[A-Z][a-z]{1,12}$/.test(w)) return;
        const low = w.toLowerCase();
        if (SENT_START_STOP.test(low)) return;
        if (DICT[low] && !GLUE_EXTRA[low]) return;
        proper[w] = (proper[w] || 0) + 1;
      });
    });
    Object.keys(proper).forEach(function (w) { names[w] = proper[w]; });
    /* 再并入统计里的生词（小写键），只在 GLUE_EXTRA 白名单里认 */
    if (unknownNames) {
      Object.keys(unknownNames).forEach(function (k) {
        const cap = k.charAt(0).toUpperCase() + k.slice(1);
        if (GLUE_EXTRA[k] && !names[cap]) names[cap] = unknownNames[k];
      });
    }
  }
  /* 只留像人名的：首字母大写、全小写后不是词典词、不是粘连残渣、不含撇号 */
  if (!Object.keys(names).length) return null;
  const list = Object.keys(names).filter(function (n) {
    if (n.length < 2 || n.length > 12) return false;
    if (!/^[A-Z][a-z]+$/.test(n)) return false;
    const low = n.toLowerCase();
    /* GLUE_EXTRA 就是"人名白名单"，对话里出现应当认出来 */
    if (GLUE_EXTRA[low]) return true;
    if (DICT[low]) return false;
    if (glueParts(low)) return false;
    return true;
  }).sort(function (a, b) { return names[b] - names[a] || a.localeCompare(b); }).slice(0, 8);
  if (!list.length) return null;
  const out = {};
  list.forEach(function (n, i) {
    const cap = n.charAt(0).toUpperCase() + n.slice(1);
    out[cap] = SPK_PALETTE[i % SPK_PALETTE.length];
  });
  return out;
}

function buildCustomScenes(parsed, unitText) {
  const out = [];
  /* 情景板块跟随 unitText 的分块结构，便于与课文板块一一对应。
     取景框（region / shots）不再"把整页等分成 N 块"——那和图片实际内容
     毫无关系，切出来必然图文不符。改成：
       - 默认用一张完整页面（region 全页），保证看到的是这张图的本体；
       - 每句给一组"均匀错开"的候选框，用户点「🔍 换画面」能自己挑；
       - 有多个板块时，每个板块绑定不同页面，避免所有板块都是同一张图。 */
  unitText.forEach(function (sec, si) {
    const lines = sec.lines.map(function (l) { return l.en; });
    if (!lines.length) return;
    const n = lines.length;
    /* 一句一个"看点"：错开纵向位置，让连续几句的取景不至于一模一样 */
    const shots = lines.map(function (_, li) {
      if (n <= 1) return [0, 0, 100, 100];
      const hh = Math.max(38, Math.floor(100 / Math.min(n, 2)));
      const top = Math.min(100 - hh, Math.round(li * (100 - hh) / (n - 1)));
      return [2, Math.max(0, top), 96, hh];
    });
    out.push({
      id: "csec" + si,
      sec: si,
      page: "p" + pad2(si + 1),
      title: sec.title,
      sub: "Scene " + (si + 1),
      /* 默认全页：看得清这张页图到底画了什么，而不是切一块出来对不上 */
      region: [0, 0, 100, 100],
      cands: [[0, 0, 100, 100], [4, 6, 92, 86]],
      lines: lines.map(function (_, li) { return li; }),
      shots: shots,
      customLines: lines
    });
  });
  return out;
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }

/* ================= 上传音频 → 自动切句对齐课文 =================
   课本配套音频通常是一整段（或几段）连续朗读，而课文是几十个句子。
   这里用 Web Audio 解码 + 能量检测把音频切成"一句话一段"，
   再按顺序（或时间比例）分配给课文句子，让孩子点任意一句都有原声。

   做法：
   1) decodeAudioData 拿到 PCM；
   2) 按 20ms 窗口算 RMS 能量，低于阈值且持续 >250ms 记为"静音间隙"；
   3) 相邻间隙之间就是一句语音；
   4) 句子数对得上就一一对应；对不上就按"每句大致秒数"把语音段均分。

   结果写进 model.lineAudio = { "英文句子": [{key|url, start, end}] }，
   课文/情景的 🔊 优先用它，没有才退回 TTS。 */
const AUDIO_ALIGN = { busy: false, progress: 0, total: 0, msg: "" };

function alignAudioToSentences(blobOrUrl, sentences, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    let AC;
    try { AC = window.AudioContext || window.webkitAudioContext; } catch (e) { AC = null; }
    if (!AC || !blobOrUrl) { resolve(null); return; }
    let ctx;
    try { ctx = new AC(); } catch (e) { resolve(null); return; }
    const finish = function (v) { try { ctx.close(); } catch (e) { } resolve(v); };
    const toBlob = function (src) {
      if (src instanceof Blob) return Promise.resolve(src);
      return fetch(src).then(function (r) { return r.blob(); }).catch(function () { return null; });
    };
    toBlob(blobOrUrl).then(function (blob) {
      if (!blob) return finish(null);
      const fr = new FileReader();
      fr.onerror = function () { finish(null); };
      fr.onload = function () {
        let pr;
        try { pr = ctx.decodeAudioData(fr.result); } catch (e) { return finish(null); }
        Promise.resolve(pr).then(function (buf) {
          try { finish(analyseBuffer(buf, sentences)); } catch (e) { finish(null); }
        }).catch(function () { finish(null); });
      };
      fr.readAsArrayBuffer(blob);
    }).catch(function () { finish(null); });
  });
}

/* 从解码后的音频里切出语音段，并映射到句子 */
function analyseBuffer(buf, sentences) {
  const ch = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const win = Math.max(1, Math.floor(sr * 0.02));          /* 20ms 窗口 */
  const nWin = Math.floor(ch.length / win);
  const rms = new Float32Array(nWin);
  let maxR = 0;
  for (let i = 0; i < nWin; i++) {
    let s = 0;
    const base = i * win;
    for (let j = 0; j < win; j++) { const v = ch[base + j]; s += v * v; }
    const r = Math.sqrt(s / win);
    rms[i] = r;
    if (r > maxR) maxR = r;
  }
  if (!maxR) return null;
  /* 阈值用峰值的一个比例，避免录音电平高低不同导致切不出来 */
  const th = Math.max(0.006, maxR * 0.12);
  /* 找出所有"有声音"的窗口游程 */
  const runs = [];
  let inRun = false, runStart = 0;
  for (let i = 0; i < nWin; i++) {
    const loud = rms[i] > th;
    if (loud && !inRun) { inRun = true; runStart = i; }
    else if (!loud && inRun) {
      inRun = false;
      runs.push([runStart * win / sr, i * win / sr]);
    }
  }
  if (inRun) runs.push([runStart * win / sr, nWin * win / sr]);
  /* 合并间隔很短的游程（词与词之间的小停顿不算换句） */
  const merged = [];
  runs.forEach(function (r) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 0.28) { last[1] = r[1]; }
    else merged.push([r[0], r[1]]);
  });
  /* 丢掉太短的（咳嗽、翻页声） */
  const speech = merged.filter(function (r) { return r[1] - r[0] > 0.25; });
  if (!speech.length) return null;
  const total = speech[speech.length - 1][1];
  const nSent = (sentences || []).length;
  if (!nSent) return { segments: speech, total: total, map: {} };

  /* 段数与句子数对得上：一一对应（最理想，通常是逐句录制的音频） */
  const map = {};
  if (Math.abs(speech.length - nSent) <= Math.max(1, Math.round(nSent * 0.15))) {
    if (speech.length === nSent) {
      sentences.forEach(function (s, i) { map[String(s)] = { start: speech[i][0], end: speech[i][1] }; });
    } else {
      /* 数量接近但不完全相等：按语音段总时长比例分配句子 */
      const per = total / nSent;
      sentences.forEach(function (s, i) {
        map[String(s)] = { start: speech[0][0] + i * per, end: Math.min(total, speech[0][0] + (i + 1) * per) };
      });
    }
  } else {
    /* 段数差很多（整段朗读、没有句间停顿）：按字符数比例分配，
       让长句子分到更长的时间片，听起来更贴合。 */
    const lens = sentences.map(function (s) { return Math.max(6, String(s).length); });
    const sum = lens.reduce(function (a, b) { return a + b; }, 0) || 1;
    let acc = 0;
    sentences.forEach(function (s, i) {
      const d = total * lens[i] / sum;
      map[String(s)] = { start: acc, end: Math.min(total, acc + d) };
      acc += d;
    });
  }
  return { segments: speech, total: total, map: map };
}

/* 播放音频的某一段（起止秒） */
/* 播放音频的某一段（起止秒）。
   fail 回调在"确实放不出来"时触发——异步探测到错误后才算失败，
   这样 speakOrPlay 能真正回落到 TTS，而不是假装成功让孩子听不到声。 */
function playAudioRange(src, start, end, fail) {
  TTS.stop();
  let a;
  try { a = (TTS._ensureEl ? TTS._ensureEl() : new Audio()); if (!a) throw 0; a.src = src; } catch (e) { if (fail) fail(); return false; }
  let failed = false;
  const onFail = function () {
    if (failed) return;
    failed = true;
    try { a.pause(); } catch (e) { }
    if (TTS._audio === a) TTS._audio = null;
    /* 如果是 blob 失效，先试着从 IndexedDB 复活再放一次 */
    if (/^blob:/i.test(String(src))) {
      reviveBlobUrl(src).then(function (fresh) {
        if (fresh && fresh !== src) playAudioRange(fresh, start, end, fail);
        else if (fail) fail();
      });
      return;
    }
    if (fail) fail();
  };
  a.onerror = onFail;
TTS._safeRate(a, S.rate);
  TTS._audio = a;
  /* iOS：readyState=0 时同步设置 currentTime 只是记录默认起播位置，
     必须在用户手势内立刻 play()，不能等 loadedmetadata，否则手势上下文丢失会被拒播。 */
  try { a.currentTime = start || 0; } catch (e) { }
  const pr = a.play();
  if (pr && pr.catch) pr.catch(onFail);
  /* 元数据到位后再校准一次起播位置。
     离线包/Service Worker 缓存刚取回时，seekable 可能还是空的，
     这时设 currentTime 会被浏览器按 0 处理——所以 canplay 后再补，
     并在头 3 秒内每 400ms 重试，直到真的落到目标位置。 */
  let seekDone = false, seekTries = 0;
  const seekToStart = function () {
    const want = start || 0;
    if (seekDone) return;
    if (!want) { seekDone = true; return; }
    try {
      if (Math.abs(a.currentTime - want) < 0.35) { seekDone = true; return; }
      a.currentTime = want;
      if (Math.abs(a.currentTime - want) < 0.35) seekDone = true;
    } catch (e) { }
    if (!seekDone && ++seekTries < 8) setTimeout(seekToStart, 400);
    else seekDone = true;
  };
  ["loadedmetadata", "canplay", "canplaythrough"].forEach(function (ev) {
    a.addEventListener(ev, seekToStart);
  });
  setTimeout(seekToStart, 200);
  /* 迟迟拿不到元数据（URL 已失效）也算失败 */
  setTimeout(function () { if (a.readyState < 1 && !failed) onFail(); }, 2500);
  if (end != null) {
    a.ontimeupdate = function () {
      if (a.currentTime >= end) { a.ontimeupdate = null; try { a.pause(); } catch (e) { } }
    };
  }
  return true;
}

/* 找一个句子对应的原声（没有就返回 null）。
   除了精确匹配，再做一次"归一化"匹配：上传的课文可能带 markdown 标记、
   全角空格或换行差异，导致存下的 key 与当前句子字面不同，
   那种情况下精确查不到就会静默没声。 */
function lineAudioOf(text) {
  const m = currentModel();
  const la = (m && m.lineAudio) || null;
  if (!la) return null;
  const raw = String(text || "");
  const direct = la[raw];
  if (direct && direct.src) return direct;
  /* 归一化索引（首次访问时构建并缓存） */
  if (m._laIndexKey !== la) {
    const idx = {};
    Object.keys(la).forEach(function (k) {
      const nk = lineKey(k);
      if (nk && !idx[nk]) idx[nk] = la[k];
    });
    m._laIndex = idx;
    m._laIndexKey = la;
  }
  const nk = lineKey(raw);
  const hit = nk && m._laIndex ? m._laIndex[nk] : null;
  if (hit && hit.src) return hit;
  /* 最后再试"包含"关系（一边是另一边的子串，且长度接近） */
  if (nk.length >= 8 && m._laIndex) {
    const keys = Object.keys(m._laIndex);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k.length < 8) continue;
      if (k.indexOf(nk) >= 0 || nk.indexOf(k) >= 0) {
        if (Math.abs(k.length - nk.length) <= Math.max(6, nk.length * 0.25)) {
          const seg = m._laIndex[k];
          if (seg && seg.src) return seg;
        }
      }
    }
  }
  return null;
}
/* 模型里所有可能指向音频的字段，统一做一次 blob 复活。
   tracks / lineAudio / words[].audio 都可能存着同一个已经失效的 blob URL，
   刷新后必须一起换掉，否则会出现"有的句子有声音、有的没声音"。 */
function reviveAllBlobs() {
  const m = currentModel();
  if (!m) return Promise.resolve(0);
  const seen = {};
  const urls = [];
  const add = function (u) {
    if (u && /^blob:/i.test(String(u)) && !seen[u]) { seen[u] = 1; urls.push(u); }
  };
  (m.tracks || []).forEach(function (t) { add(t.file); });
  Object.keys(m.lineAudio || {}).forEach(function (k) { add((m.lineAudio[k] || {}).src); });
  (m.words || []).forEach(function (w) {
    if (!w.audio) return;
    ["word", "alt", "ex", "zh"].forEach(function (f) { add(w.audio[f]); });
  });
  (m.phrases || []).forEach(function (w) {
    if (!w.audio) return;
    ["word", "alt", "ex", "zh"].forEach(function (f) { add(w.audio[f]); });
  });
  if (!urls.length) return Promise.resolve(0);
  let n = 0;
  return urls.reduce(function (chain, u) {
    return chain.then(function () {
      return reviveBlobUrl(u).then(function (fresh) { if (fresh && fresh !== u) n++; });
    });
  }, Promise.resolve()).then(function () { return n; });
}
/* 按 blob URL 找回 IndexedDB 里的 Blob 并换成新 URL。
   刷新页面后旧 blob: URL 一定失效，这里统一做一次"复活"，
   让恢复后的词汇音频/课文原声都能真正播出来。 */
function reviveBlobUrl(url) {
  if (!/^blob:/i.test(String(url || ""))) return Promise.resolve(url);
  const m = currentModel();
  if (!m) return Promise.resolve(url);
  const tracks = m.tracks || [];
  const la = m.lineAudio || {};
  /* 1) 优先用 tracks 里同名 URL 的 blobKey */
  let key = "";
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i].file === url && tracks[i].blobKey) { key = tracks[i].blobKey; break; }
  }
  /* 2) 其次用 lineAudio 里记下的 blobKey */
  if (!key) {
    const ks = Object.keys(la);
    for (let i = 0; i < ks.length; i++) {
      const seg = la[ks[i]];
      if (seg && seg.src === url && seg.blobKey) { key = seg.blobKey; break; }
    }
  }
  /* 3) 最后按"音频序号"猜：lineAudio 里 track 字段对应的第几个上传音频 */
  if (!key) {
    const ks = Object.keys(la);
    for (let i = 0; i < ks.length; i++) {
      const seg = la[ks[i]];
      if (seg && seg.src === url && typeof seg.track === "number" && seg.track >= 0) {
        const t = tracks[seg.track];
        if (t && t.blobKey) { key = t.blobKey; break; }
      }
    }
  }
  if (!key) return Promise.resolve(url);
  return dbGet(key).then(function (blob) {
    if (!blob) return url;
    const fresh = URL.createObjectURL(blob);
    tracks.forEach(function (t) { if (t.file === url) t.file = fresh; });
    Object.keys(la).forEach(function (k) { if (la[k] && la[k].src === url) la[k].src = fresh; });
    ["words", "phrases"].forEach(function (coll) {
      (m[coll] || []).forEach(function (w) {
        if (!w.audio) return;
        ["word", "alt", "ex", "zh"].forEach(function (f) { if (w.audio[f] === url) w.audio[f] = fresh; });
      });
    });
    /* 记住新 URL 对应的 blobKey，方便下次 */
    Object.keys(la).forEach(function (k) { if (la[k] && la[k].src === fresh) la[k].blobKey = key; });
    return fresh;
  }).catch(function () { return url; });
}


function buildCustomStoryEvents(parsed) {
  const cand = parsed.sentences.filter(function (s) {
    const wc = wordTokens(s).length;
    return wc >= 5 && wc <= 20;
  }).slice(0, 6);
  return cand.map(function (s) { return { t: s, zh: "" }; });
}

/* 判断题用的句子：去掉 ①② 序号和 "Daming: " 这样的说话人前缀；
   疑问句不适合判断对错，直接跳过。 */
function tfStatementOf(s) {
  let t = String(s || "").replace(/^\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*/, "").trim();
  if (/[?？]\s*$/.test(t)) return "";
  t = ttsTextOf(t);
  return /[A-Za-z]/.test(t) ? t : "";
}
function buildCustomStoryTF(parsed) {
  const cand = parsed.sentences.map(tfStatementOf)
    .filter(function (s) { return s && wordTokens(s).length >= 5; })
    .slice(0, 10);
  const out = [];
  cand.forEach(function (s, i) {
    if (i % 2 === 0) out.push({ s: s, ok: true, exp: "原文就是这样写的。" });
    else {
      const mu = mutateSentence(s, { sentences: parsed.sentences, words: [], kind: "custom" });
      if (mu && mu !== s) out.push({ s: mu, ok: false, exp: "原文是：" + s });
    }
  });
  return out.slice(0, 6);
}

/* 内置单元专用：只从「故事/短文」板块抽句子做判断题，跳过封面和学习目标 */
function buildStoryTFFromSections(m) {
  const secs = (m.unitText || []).filter(function (sec) {
    const t = sec.title || "";
    return t !== "课文" && t.indexOf("Get ready") !== 0;
  });
  const pool = [];
  secs.forEach(function (sec) {
    (sec.lines || []).forEach(function (l) {
      const en = tfStatementOf(l.en);
      if (en && wordTokens(en).length >= 5 && pool.indexOf(en) < 0) pool.push(en);
    });
  });
  const out = [];
  pool.slice(0, 10).forEach(function (s, i) {
    if (i % 2 === 0) { out.push({ s: s, ok: true, exp: "原文就是这样写的。" }); return; }
    const mu = mutateSentence(s, { sentences: m.sentences || [], words: m.words || [], kind: "custom" });
    if (mu && mu !== s) out.push({ s: mu, ok: false, exp: "原文是：" + s });
  });
  return out.slice(0, 6);
}

/* ---- 写一写（用连接词造句） ---- */
function buildCustomWriteTasks(parsed) {
  const out = [];
  const joins = [
    { w: "and", zh: "和；并且" },
    { w: "but", zh: "但是" },
    { w: "because", zh: "因为" }
  ];
  joins.forEach(function (j) {
    const hit = parsed.sentences.filter(function (s) {
      return new RegExp("\\b" + j.w + "\\b", "i").test(s);
    })[0];
    if (hit) {
      out.push({
        prompt: "用 " + j.w + "（" + j.zh + "）说一句关于这一课的话。",
        ref: hit,
        exp: "参考句来自课文，注意 " + j.w + " 前后连接的内容。"
      });
    }
  });
  if (!out.length && parsed.sentences.length) {
    out.push({ prompt: "用一句话说说这一课讲的是什么。", ref: parsed.sentences[0], exp: "可以参考课文第一句。" });
  }
  return out;
}

/* ---- 口语挑战 ---- */
function buildCustomSpeakTask(parsed, words) {
  const frames = parsed.sentences.filter(function (s) {
    const wc = wordTokens(s).length;
    return wc >= 4 && wc <= 12;
  }).slice(0, 5);
  const key = words.slice(0, 3).map(function (w) { return w.en; });
  return {
    title: "说一说这一课",
    tip: key.length ? "先读熟这几个词：" + key.join(" / ") + "，再把下面的句子读出来。" : "把下面的句子读出来，注意语音语调。",
    frames: frames.length ? frames : parsed.sentences.slice(0, 3)
  };
}

function buildCustomPassages(model) {
  const out = [];
  for (let i = 0; i < model.paragraphs.length && out.length < 3; i++) {
    const sents = splitSentences(model.paragraphs[i]);
    if (sents.length >= 2 && sents.length <= 6) {
      const qs = [];
      const cand = sample(sents.filter(function (s) { return wordTokens(s).length >= 5; }), 2);
      cand.forEach(function (s) {
        const opts = [s];
        for (let k = 0; k < 8 && opts.length < 4; k++) {
          const mu = mutateSentence(s, model);
          if (mu && opts.indexOf(mu) < 0) opts.push(mu);
        }
        while (opts.length < 4) {
          const other = pick(model.sentences);
          if (other !== s && opts.indexOf(other) < 0) opts.push(other); else break;
        }
        if (opts.length >= 3) qs.push({ q: "短文中出现了哪一个句子？", opts: opts, a: 0, exp: "原文：" + s });
      });
      if (qs.length) out.push({ title: "短文 " + (out.length + 1), sents: sents, qs: qs });
    }
  }
  return out;
}

/* 内置单元专用：短文题只取"短文 / 拓展阅读"板块，
   避免拿到封面或练习指令（那些段落太短，问"短文里出现了哪一句"没意义）。 */
function buildPassagesFromSections(m) {
  const WANTED = ["Speed up · 短文", "Let's explore · 拓展阅读"];
  const out = [];
  (m.unitText || []).forEach(function (sec) {
    if (out.length >= 3) return;
    if (WANTED.indexOf(sec.title) < 0) return;
    /* sec.lines 是已经切好的逐句 [{en, zh}]；sec.paras 是分段的行数组，别直接交给 splitSentences */
    let sents = (sec.lines || []).map(function (l) { return String(l.en || "").trim(); })
      .filter(function (x) {
        if (wordTokens(x).length < 5) return false;
        if (/[?？]\s*$/.test(x)) return false;      /* 问题/指令不适合当短文句 */
        if (!/[a-z]/.test(x)) return false;          /* 全大写小标题（SCIENCE: …）跳过 */
        return true;
      })
      .slice(0, 6);
    if (sents.length < 2) return;
    const qs = [];
    sample(sents.filter(function (x) { return wordTokens(x).length >= 5; }), 2).forEach(function (x) {
      const opts = [x];
      for (let k = 0; k < 8 && opts.length < 4; k++) {
        const mu = mutateSentence(x, m);
        if (mu && opts.indexOf(mu) < 0) opts.push(mu);
      }
      if (opts.length >= 3) qs.push({ q: "短文中出现了哪一个句子？", opts: opts, a: 0, exp: "原文：" + x });
    });
    if (qs.length) out.push({ title: sec.title.replace(" · ", "："), sents: sents, qs: qs });
  });
  return out;
}

/* 自定义课文语法题生成（输出 {q, opts, a, exp}，与 GRAMMAR_QS 同构） */
function genGrammarCustom(model) {
  const out = [];
  const seen = {};
  function push(q) {
    if (!q || out.length >= 16) return;
    if (seen[q.q]) return;
    seen[q.q] = 1;
    out.push(q);
  }
  model.sentences.forEach(function (s) {
    if (out.length >= 16) return;
    /* a / an */
    let m = s.match(/\b(a|an)\s+([a-zA-Z]{3,})/);
    if (m) {
      const noun = m[2].toLowerCase();
      const base = lemma(noun) || noun;
      if (DICT[base]) {
        const blank = s.replace(/\b(a|an)(\s+)/i, "____$2");
        push({
          q: blank, sub: "选一选：a 还是 an？", kind: "grammar",
          opts: ["a", "an"], a: /^a$/i.test(m[1]) ? 0 : 1,
          exp: "以元音音素开头的单词前用 an，辅音音素开头用 a。" + base + "：" + dictZh(base)
        });
      }
    }
    /* is / are */
    m = s.match(/\b(is|are)\b/);
    if (m) {
      const blank = s.replace(/\b(is|are)\b/, "____");
      push({
        q: blank, sub: "选一选：be 动词", kind: "grammar",
        opts: ["am", "is", "are"], a: m[1] === "is" ? 1 : 2,
        exp: "原句用的是 " + m[1] + "。I 用 am，单数（he/she/it/一个人）用 is，you/复数用 are。"
      });
    }
    /* have / has */
    m = s.match(/\b(has|have)\b/);
    if (m) {
      const blank = s.replace(/\b(has|have)\b/, "____");
      push({
        q: blank, sub: "选一选：have 还是 has？", kind: "grammar",
        opts: ["have", "has"], a: m[1] === "has" ? 1 : 0,
        exp: "原句用的是 " + m[1] + "。第三人称单数用 has，其余用 have。"
      });
    }
    /* 第三人称单数动词（直接剥离 -s/-es/-ies 找动词原形） */
    const toks = wordTokens(s);
    for (let i = 0; i < toks.length; i++) {
      const low = toks[i].toLowerCase();
      if (low.length <= 3 || !/s$/.test(low) || /(is|has)$/.test(low)) continue;
      let base = null;
      if (/ies$/.test(low)) base = low.slice(0, -3) + "y";
      else if (/(ch|sh|ss|x|z|o)es$/.test(low)) base = low.slice(0, -2);
      else if (/[^s]s$/.test(low)) base = low.slice(0, -1);
      if (!base || !DICT[base] || !/^v\./.test(DICT[base])) continue;
      const blank = s.replace(new RegExp("\\b" + toks[i].replace(/[-']/g, "[-']") + "\\b"), "____");
      push({
        q: blank, sub: "动词的正确形式", kind: "grammar",
        opts: [low, base, base + "ing"], a: 0,
        exp: "主语是第三人称单数时，动词用三单形式 " + low + "（" + base + "：" + dictZh(base) + "）。"
      });
      break;
    }
  });
  return out;
}

/* 干扰句变异（听句选句） */
const PRON_SWAP = { he: "she", she: "he", his: "her", my: "your", your: "my", our: "your", we: "they", they: "we", "we're": "they're" };
function mutateSentence(sent, model) {
  const tokens = sent.split(" ");
  const idxContent = [];
  tokens.forEach(function (t, i) {
    const low = t.toLowerCase().replace(/[^a-z'-]/g, "");
    if (low.length >= 3 && /^[a-z]/.test(low) && t[0] !== t[0].toUpperCase()) {
      const base = lemma(low);
      if (base && DICT[base] && isContentPos(dictPos(base))) idxContent.push(i);
    }
  });
  const kindPool = [];
  if (idxContent.length) kindPool.push("word");
  if (tokens.some(function (t) { return PRON_SWAP[t.toLowerCase()]; })) kindPool.push("pron");
  if (tokens.some(function (t) { return /^(is|are)$/i.test(t); })) kindPool.push("be");
  if (!kindPool.length) return null;
  const kind = pick(kindPool);
  const out = tokens.slice();
  if (kind === "word") {
    const i = pick(idxContent);
    const low = out[i].toLowerCase().replace(/[^a-z'-]/g, "");
    const base = lemma(low);
    const pos = dictPos(base);
    const cands = Object.keys(DICT).filter(function (w) {
      return w !== base && w.length > 2 && dictPos(w) === pos && Math.abs(w.length - base.length) <= 4;
    });
    if (!cands.length) return null;
    out[i] = out[i].replace(new RegExp(low, "i"), pick(cands));
  } else if (kind === "pron") {
    const i = tokens.findIndex(function (t) { return PRON_SWAP[t.toLowerCase()]; });
    const low = out[i].toLowerCase();
    out[i] = out[i].replace(new RegExp(low, "i"), PRON_SWAP[low]);
  } else {
    const i = tokens.findIndex(function (t) { return /^(is|are)$/i.test(t); });
    out[i] = /^is$/i.test(out[i]) ? "are" : "is";
  }
  const res = out.join(" ").replace(/\s+/g, " ").trim();
  return res === sent ? null : res;
}

/* ================= 出题引擎 ================= */
function shuffleOptions(q) {
  if (q.kind === "reorder") { q.tokens = shuffle(q.tokens); return q; }
  const n = q.options.length;
  const idx = shuffle(q.options.map(function (_, i) { return i; }));
  q.options = idx.map(function (i) { return q.options[i]; });
  if (typeof q.answer === "number") q.answer = idx.indexOf(q.answer);
  return q;
}
function mkQ(obj) {
  const q = {
    id: hashId(obj.kind + "::" + obj.prompt + "::" + (obj.options || []).join("|")),
    kind: obj.kind, prompt: obj.prompt, sub: obj.sub || "", audio: obj.audio || obj.say || null,
    audioFile: obj.audioFile || null,
    options: obj.options, answer: obj.answer, explain: obj.explain || "",
    sentence: obj.sentence || null, tokens: obj.tokens || null, srsKey: obj.srsKey || null,
    srsZh: obj.srsZh || null
  };
  return shuffleOptions(q);
}
/* 题目发音：优先课本/真人音频文件，失败回退合成语音 */
function playQuestionAudio(q) {
  if (q.audioFile) {
    /* 已预取 → 放真人音频 */
    if (TTS._blobs && TTS._blobs[q.audioFile]) {
      TTS.playFile(q.audioFile, { fallback: q.audio ? function () { speak(q.audio); } : null });
      return;
    }
    /* iOS 且未预取：直接合成音（手势内可靠），避免慢隧道干等又被拦 */
    if (isIOS() && q.audio) { speak(q.audio); return; }
    TTS.playFile(q.audioFile, { fallback: q.audio ? function () { speak(q.audio); } : null });
    return;
  }
  if (q.audio) speak(q.audio);
}

/* ---------- 大炮射击动画（选择题） ---------- */
function popSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    popSound.ctx = popSound.ctx || new AC();
    const ctx = popSound.ctx;
    if (ctx.state === "suspended") ctx.resume();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(300, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(80, ctx.currentTime + 0.18);
    g.gain.setValueAtTime(0.16, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.22);
  } catch (e) {}
}
/* 炮台转向 + 炮弹飞行的公共实现。
   layer = 动画层（position:absolute 覆盖舞台）；barrel/wheel = 炮管与炮轮；
   btn = 目标元素；delay = 转向后延迟多久开炮（让孩子看清瞄准）。 */
function fireCannonCore(layer, barrel, wheel, btn, onHit, delay) {
  if (!layer || !barrel || !wheel || !btn) { if (onHit) onHit(); return; }
  const c = layer.getBoundingClientRect();
  const w = wheel.getBoundingClientRect();
  const t = btn.getBoundingClientRect();
  const px = w.left + w.width / 2 - c.left;
  const py = w.top + w.height / 2 - c.top;
  const ex = t.left + t.width / 2 - c.left;
  const ey = t.top + t.height / 2 - c.top;
  const ang = Math.atan2(ey - py, ex - px) * 180 / Math.PI;
  barrel.style.transform = "rotate(" + ang.toFixed(1) + "deg)";
  const rad = ang * Math.PI / 180;
  const sx = px + Math.cos(rad) * 22;
  const sy = py + Math.sin(rad) * 22;
  const dist = Math.sqrt((ex - sx) * (ex - sx) + (ey - sy) * (ey - sy));
  const dur = Math.max(150, Math.min(380, Math.round(dist * 1.4)));
  setTimeout(function () {
    const ball = document.createElement("div");
    ball.className = "cannon-ball";
    ball.style.left = (sx - 7) + "px";
    ball.style.top = (sy - 7) + "px";
    ball.style.setProperty("--dx", (ex - sx) + "px");
    ball.style.setProperty("--dy", (ey - sy) + "px");
    ball.style.animationDuration = dur + "ms";
    layer.appendChild(ball);
    const smoke = document.createElement("div");
    smoke.className = "cannon-smoke";
    smoke.textContent = "💨";
    smoke.style.left = (sx + Math.cos(rad) * 10 - 10) + "px";
    smoke.style.top = (sy + Math.sin(rad) * 10 - 10) + "px";
    layer.appendChild(smoke);
    popSound();
    setTimeout(function () { smoke.remove(); }, 600);
    setTimeout(function () {
      ball.remove();
      const boom = document.createElement("div");
      boom.className = "cannon-boom";
      boom.textContent = "💥";
      boom.style.left = ex + "px";
      boom.style.top = ey + "px";
      layer.appendChild(boom);
      setTimeout(function () { boom.remove(); }, 500);
      btn.classList.add("opt-hit");
      setTimeout(function () { btn.classList.remove("opt-hit"); }, 500);
      if (onHit) onHit();
    }, dur);
  }, delay || 0);
}
function fireCannon(btn, onHit) {
  const card = $("#qcard");
  const layer = card ? card.querySelector(".cannon-layer") : null;
  const barrel = card ? card.querySelector(".cannon-barrel") : null;
  const wheel = card ? card.querySelector(".cannon-wheel") : null;
  fireCannonCore(layer, barrel, wheel, btn, onHit, 0);
}
/* 满分庆祝：全屏彩带礼花 */
function launchConfetti() {
  const layer = document.createElement("div");
  layer.className = "confetti-layer";
  const colors = ["#f5222d", "#fa8c16", "#fadb14", "#52c41a", "#1890ff", "#722ed1", "#eb2f96"];
  const emojis = ["⭐", "🌟", "✨", "🎊", "🎉"];
  for (let i = 0; i < 46; i++) {
    const p = document.createElement("div");
    if (i % 6 === 0) { p.className = "confetti confetti-emoji"; p.textContent = emojis[(i / 6) % emojis.length]; }
    else { p.className = "confetti"; p.style.background = colors[i % colors.length]; }
    p.style.left = (Math.random() * 100) + "%";
    p.style.animationDelay = (Math.random() * 1.4).toFixed(2) + "s";
    p.style.animationDuration = (2.2 + Math.random() * 2).toFixed(2) + "s";
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(function () { layer.remove(); }, 6800);
}
/* 答错提示：给出所选错误选项的意思（英语选项查词典，汉语选项反向查词典） */
function zhToEn(zhText) {
  if (!zhText) return "";
  /* 先精确匹配释义（dictZh 带词性前缀，整体比对），再按「分号/逗号/空格切分后的义项」匹配 */
  const keys = Object.keys(DICT);
  for (let i = 0; i < keys.length; i++) { if (dictZh(keys[i]) === zhText) return keys[i]; }
  const aliases = [zhText].concat(zhText.split(/[；;，,、\s]+/)).filter(Boolean);
  for (let i = 0; i < keys.length; i++) {
    const zh = dictZh(keys[i]);
    for (let j = 0; j < aliases.length; j++) {
      const a = aliases[j].replace(/^[a-z]+\./, "");
      if (a.length >= 2 && (zh === a || zh.indexOf(a) >= 0 || a === zh.replace(/^[a-z]+\./, ""))) return keys[i];
    }
  }
  return "";
}
function meaningHint(q, wrongText) {
  if (!wrongText) return "";
  if (/^[a-zA-Z][a-zA-Z' -]*$/.test(wrongText)) {
    const zh = dictZh((lemma(wrongText) || wrongText).toLowerCase());
    if (zh) return wrongText + " 的意思是「" + zh + "」，不是它哦。";
    return "";
  }
  const en = zhToEn(wrongText);
  if (en) return "「" + wrongText + "」是 " + en + "，不是本题答案哦。";
  return "";
}

/* 词汇 */
function genWordE2C(model, n) {
  return sample(model.words, n).map(function (w) {
    const others = pickDistinct(model.words, 3, function (x) { return x.zh; }, [w.zh]);
    return mkQ({
      kind: "word-e2c", prompt: w.en, sub: w.pos ? w.pos + " 选出正确的汉语意思" : "选出正确的汉语意思",
      options: [w.zh].concat(others.map(function (o) { return o.zh; })),
      answer: 0, explain: w.en + " " + (w.pos || "") + " " + w.zh + (w.ex ? "\n例句：" + w.ex : ""),
      srsKey: w.en, srsZh: w.zh, say: w.en
    });
  });
}
function genWordC2E(model, n) {
  return sample(model.words, n).map(function (w) {
    const others = pickDistinct(model.words, 3, function (x) { return x.en; }, [w.en]);
    return mkQ({
      kind: "word-c2e", prompt: w.zh, sub: "选出正确的英语单词",
      options: [w.en].concat(others.map(function (o) { return o.en; })),
      answer: 0, explain: w.en + " " + (w.pos || "") + " " + w.zh + (w.ex ? "\n例句：" + w.ex : ""),
      srsKey: w.en, srsZh: w.zh
    });
  });
}
/* 听音题优先挑"有真人音频"的词，让练习用上教材原声；
   没有真人音频的词只补足数量，不影响整卷。 */
function sampleListenWords(model, n) {
  const all = (model && model.words) || [];
  const withAudio = all.filter(function (w) { return w.audio && w.audio.word; });
  const noAudio = all.filter(function (w) { return !(w.audio && w.audio.word); });
  if (!withAudio.length) return sample(all, n);
  const want = Math.min(n, withAudio.length + noAudio.length);
  /* 80% 用真声词，剩下的补普通词，避免题型太单一 */
  const nReal = Math.min(withAudio.length, Math.max(1, Math.round(want * 0.8)));
  const picked = sample(withAudio, nReal);
  const rest = sample(noAudio, want - picked.length);
  return shuffle(picked.concat(rest)).slice(0, want);
}
/* 听力题专用：只挑有真人音频的词；不够 n 个时才用无音频词补齐 */
function sampleAudibleWords(model, n) {
  const all = (model && model.words) || [];
  const withA = all.filter(function (w) { return w.audio && w.audio.word; });
  if (withA.length >= n) return sample(withA, n);
  const noA = all.filter(function (w) { return !(w.audio && w.audio.word); });
  return shuffle(withA.concat(sample(noA, Math.max(0, n - withA.length)))).slice(0, n);
}
function genListenWord(model, n) {
  return sampleAudibleWords(model, n).map(function (w) {
    const others = pickDistinct(model.words, 3, function (x) { return x.en; }, [w.en]);
    const af = w.audio ? (Math.random() < 0.5 ? w.audio.word : (w.audio.alt || w.audio.word)) : null;
    return mkQ({
      kind: "listen-word", prompt: "🔊 听发音，选出你听到的单词", audio: w.en, audioFile: af,
      options: [w.en].concat(others.map(function (o) { return o.en; })),
      answer: 0, explain: w.en + " " + (w.pos || "") + " " + w.zh, srsKey: w.en, srsZh: w.zh
    });
  });
}
function genListenWordZh(model, n) {
  /* 与"听音选词"一致：只挑有真人音频的词，避免抽到只能靠 TTS 的词导致设备无声 */
  return sampleAudibleWords(model, n).map(function (w) {
    const others = pickDistinct(model.words, 3, function (x) { return x.zh; }, [w.zh]);
    const af = w.audio ? w.audio.word : null;
    return mkQ({
      kind: "listen-word-zh", prompt: "🔊 听发音，选出正确的汉语意思", audio: w.en, audioFile: af,
      options: [w.zh].concat(others.map(function (o) { return o.zh; })),
      answer: 0, explain: w.en + " " + (w.pos || "") + " " + w.zh, srsKey: w.en, srsZh: w.zh
    });
  });
}
/* 短语 */
function genPhraseE2C(model, n) {
  return sample(model.phrases, n).map(function (p) {
    const others = pickDistinct(model.phrases, 3, function (x) { return x.zh; }, [p.zh]);
    return mkQ({
      kind: "phrase-e2c", prompt: p.en, sub: "选出正确的汉语意思",
      options: [p.zh].concat(others.map(function (o) { return o.zh; })),
      answer: 0, explain: p.en + " " + p.zh + (p.ex ? "\n例句：" + p.ex : ""), srsKey: p.en, srsZh: p.zh, say: p.en
    });
  });
}
function genPhraseC2E(model, n) {
  return sample(model.phrases, n).map(function (p) {
    const others = pickDistinct(model.phrases, 3, function (x) { return x.en; }, [p.en]);
    return mkQ({
      kind: "phrase-c2e", prompt: p.zh, sub: "选出正确的英语短语",
      options: [p.en].concat(others.map(function (o) { return o.en; })),
      answer: 0, explain: p.en + " " + p.zh + (p.ex ? "\n例句：" + p.ex : ""), srsKey: p.en, srsZh: p.zh
    });
  });
}
/* 「听短语选短语」：优先用有真人/合成短语音频或离线包的短语，避免没声音 */
function phraseHasAudio(p) {
  if (!p) return false;
  if (p.audio && (p.audio.word || p.audio.alt)) return true;
  try { return !!(typeof TTS !== "undefined" && TTS._offlineCovers && TTS._offlineCovers(p.en)); } catch (e) { return false; }
}
function genListenPhrase(model, n) {
  const all = (model.phrases || []).filter(function (p) { return p && p.en; });
  if (!all.length) return [];
  const strong = all.filter(phraseHasAudio), weak = all.filter(function (p) { return !phraseHasAudio(p); });
  let pool = strong.slice();
  if (pool.length < n) pool = pool.concat(weak);
  return sample(pool, n).map(function (p) {
    const others = pickDistinct(all, 3, function (x) { return x.en; }, [p.en]);
    const af = (p.audio && (p.audio.word || p.audio.alt)) || null;
    return mkQ({
      kind: "listen-phrase", prompt: "🔊 听发音，选出你听到的短语", audio: p.en, audioFile: af,
      options: [p.en].concat(others.map(function (o) { return o.en; })),
      answer: 0, explain: p.en + " " + p.zh, srsKey: p.en, srsZh: p.zh
    });
  });
}
/* 语法选择 */
function genGrammar(model, n) {
  return sample(model.grammarQs, n).map(function (g) {
    return mkQ({
      kind: "grammar", prompt: g.q, sub: "选择正确的选项填空",
      options: g.opts, answer: g.a, explain: g.exp
    });
  });
}
/* 选词填空（语境词汇） */
function genCloze(model, n) {
  const out = [];
  const sents = shuffle(model.sentencePool || model.sentences || []);
  for (let i = 0; i < sents.length && out.length < n; i++) {
    const s = sents[i];
    const toks = s.split(" ");
    const cands = [];
    toks.forEach(function (t, idx) {
      const low = t.toLowerCase().replace(/[^a-z'-]/g, "");
      if (low.length >= 3 && low.indexOf("'") < 0 && /^[a-z]/.test(low) && t[0] !== t[0].toUpperCase()) {
        const base = lemma(low);
        if (base && DICT[base] && isContentPos(dictPos(base))) cands.push({ idx: idx, low: low, base: base });
      }
    });
    if (!cands.length) continue;
    const c = pick(cands);
    const pos = dictPos(c.base);
    const others = Object.keys(DICT).filter(function (w) {
      return w !== c.base && w.length > 2 && dictPos(w) === pos;
    });
    if (others.length < 3) continue;
    const blanked = s.replace(new RegExp("\\b" + c.low.replace(/[-']/g, "[-']") + "\\b", "i"), "____");
    if (blanked === s) continue;
    out.push(mkQ({
      kind: "cloze", prompt: blanked, sub: "选词填空",
      options: [c.low].concat(sample(others, 3)),
      answer: 0,
      explain: "（" + DICT[c.base] + "）", reveal: "正确答案：" + c.low + "\n原句：" + s
    }));
  }
  return out;
}
/* 连词成句 */
function genReorder(model, n) {
  const pool = (model.reorderSents || model.sentences || []).filter(function (s) {
    const wc = wordTokens(s).length;
    return wc >= 4 && wc <= 9;
  });
  return sample(pool, n).map(function (s) {
    return mkQ({
      kind: "reorder", prompt: "点击单词，排成正确的句子",
      tokens: shuffle(wordTokens(s)),
      sentence: s, answer: -1, options: [],
      explain: "正确语序：" + s + (model.zhMap && model.zhMap[s] ? "\n" + model.zhMap[s] : "")
    });
  });
}
/* ===== Unit 4 教材解读 · 专项练习（突出重点·多加练习） =====
   题面固定取自《小学教材全解》Unit 4 要点，不随机改句，保证和教材一致。 */
function _u4key() { return (typeof UNIT4_KEY !== "undefined") ? UNIT4_KEY : null; }
/* 语音：字母组合 ai / ay 发 /eɪ/ */
function genPhonicsKeyU4(n) {
  const K = _u4key(); if (!K || !K.phonics) return [];
  const P = ["/eɪ/", "/iː/", "/aɪ/", "/æ/"];
  const mk = function (prompt, options, answer, explain) {
    return mkQ({ kind: "grammar", prompt: prompt, sub: "语音 · ai / ay 发 /eɪ/", options: options, answer: answer, explain: explain });
  };
  const list = [
    mk("下面哪个单词含有字母组合 ay？", ["afraid", "may", "rain", "fail"], 1, "may 含 ay，发 /eɪ/；afraid / rain / fail 含 ai。"),
    mk("下面哪个单词含有字母组合 ai？", ["may", "okay", "today", "rain"], 3, "rain 含 ai；may / okay / today 含 ay。"),
    mk("afraid 中字母组合 ai 发什么音？", P.slice(), 0, "ai 发 /eɪ/：afraid、fail、rain。"),
    mk("today 中字母组合 ay 发什么音？", P.slice(), 0, "ay 发 /eɪ/：may、okay、today。"),
    mk("选出与 afraid 中 ai 发音相同的一项。", ["may", "cat", "sit", "sun"], 0, "may 的 ay 也发 /eɪ/；cat /æ/、sit /ɪ/、sun /ʌ/。"),
    mk("下面哪个单词划线部分发音与其他三个不同？", ["may", "okay", "rain", "cat"], 3, "may / okay / rain 都发 /eɪ/，cat 发 /æ/。"),
    mk("rain 与下列哪个单词划线部分发音相同？", ["may", "big", "dog", "cup"], 0, "rain(ai) 与 may(ay) 都发 /eɪ/。"),
    mk("下面哪一组单词划线部分发音都相同？", ["afraid / fail / may", "afraid / cat / sun", "may / sit / dog", "rain / big / cup"], 0, "ai 和 ay 都发 /eɪ/：afraid、fail、may 相同。")
  ];
  return sample(list, Math.min(n || 8, list.length));
}
/* 语法：be going to 三种句式 + be 随主语变 */
function genBeGoingToU4(n) {
  const BE = ["am", "is", "are", "be"];
  const mk = function (prompt, options, answer, explain) {
    return mkQ({ kind: "grammar", prompt: prompt, sub: "语法 · be going to", options: options, answer: answer, explain: explain });
  };
  const list = [
    mk("I ____ going to work hard.", BE.slice(), 0, "主语 I 用 am：I am going to work hard."),
    mk("There ____ going to be a test again.", BE.slice(), 1, "There be 句型用 is：There is going to be a test again."),
    mk("She ____ going to learn new moves.", BE.slice(), 1, "第三人称单数 she 用 is。"),
    mk("They ____ going to have lunch.", BE.slice(), 2, "复数 they 用 are。"),
    mk("We're going to have the test tomorrow. 改成否定句：", ["We're not going to have the test tomorrow.", "We don't going to have the test tomorrow.", "We aren't go to have the test tomorrow.", "We not going to have the test tomorrow."], 0, "否定句在 be 后加 not：We're not / We aren't going to ..."),
    mk("He is going to walk to school. 改成否定句：", ["He isn't going to walk to school.", "He doesn't going to walk to school.", "He not is going to walk to school.", "He don't going to walk to school."], 0, "is + not = isn't：He isn't going to walk to school."),
    mk("You are going to dance this Saturday. 改成一般疑问句：", ["Are you going to dance this Saturday?", "Do you going to dance this Saturday?", "You are going to dance this Saturday?", "Are you go to dance this Saturday?"], 0, "把 be 提到主语前：Are you going to dance this Saturday?"),
    mk("Our school's going to have a girls' basketball team. 改成一般疑问句：", ["Is our school going to have a girls' basketball team?", "Does our school going to have a girls' basketball team?", "Our school is going to have a girls' basketball team?", "Is our school go to have a girls' basketball team?"], 0, "be 提前：Is our school going to have ... ?")
  ];
  return sample(list, Math.min(n || 8, list.length));
}
/* 课文：Lingling 日记事件排序 */
function genStoryOrderU4() {
  const K = _u4key(); if (!K || !K.storyOrder) return [];
  const ev = K.storyOrder;
  return ev.map(function (_, i) {
    return mkQ({
      kind: "grammar", prompt: "Lingling 的日记里，按时间顺序第 " + (i + 1) + " 件事是？",
      sub: "课文 · 事件排序", options: ev.slice(), answer: i,
      explain: "第 " + (i + 1) + " 件事：" + ev[i]
    });
  });
}
/* 课文完形：用 be going to 填空 */
function genClozeU4() {
  const K = _u4key(); if (!K || !K.cloze) return [];
  return K.cloze.map(function (c) {
    return mkQ({
      kind: "cloze", prompt: c.s, sub: "课文完形 · 用 be going to 填空",
      options: c.opts.slice(), answer: c.opts.indexOf(c.a),
      explain: "正确答案：" + c.a + "\n" + c.zh
    });
  });
}
/* 名言理解与作者 */
function genQuoteU4() {
  const K = _u4key(); if (!K || !K.quotes) return [];
  return K.quotes.map(function (q) {
    return mkQ({
      kind: "grammar", prompt: q.q, sub: "名言 · Let's explore",
      options: q.opts.slice(), answer: q.opts.indexOf(q.a),
      explain: q.quote + "（" + q.zh + "）—— " + q.author
    });
  });
}
/* 听句选句 */
/* 「听句选句」只挑真的能出声的句子：
   - 去说话人前缀（Mum: / Amy: …），去掉板块标题（Start up · Let's read / Class survey…）
   - 优先用有真人原声(lineAudio)或离线语音包覆盖的句子，避免"有的句子没声音、没法选" */
function listenSentenceClean(s) {
  let t = String(s == null ? "" : s);
  try { t = ttsTextOf(t); } catch (e) {}
  t = t.replace(/\s+/g, " ").trim();
  /* 去掉残留的成对/单边引号（课本原文里有 "Wow! …" 这类） */
  t = t.replace(/^[\s"'\u201c\u201d\u2018\u2019]+/, "").replace(/[\s"'\u201c\u201d\u2018\u2019]+$/, "").trim();
  /* 省略号结尾说明是残句，直接不要 */
  if (/(\.\.\.|\u2026)$/.test(t)) return "";
  return t;
}
function isSectionHeadingLine(s) {
  const t = String(s || "").trim();
  if (!t || t.length > 46) return false;
  return /^(start\s*up|speed\s*up|fuel\s*up|hit\s*it\s*big|wrap\s*up|in\s+focus|get\s+ready|let'?s\s+explore|class\s+survey|activity|unit\s*\d|read\s+(and|again)|listen\s+(and|again)|look\s+and|work\s+in|think\s+(and|about))/i.test(t);
}
function listenSentenceHasAudio(s) {
  try { const la = lineAudioOf(s); if (la && la.src) return true; } catch (e) {}
  try { return !!(typeof TTS !== "undefined" && TTS._offlineCovers && TTS._offlineCovers(s)); } catch (e) { return false; }
}
function genListenSent(model, n) {
  const raw = (model.listenSents && model.listenSents.length ? model.listenSents : model.sentences || []);
  const seen = {}, strong = [], weak = [];
  raw.forEach(function (s0) {
    if (!s0) return;
    const clean = listenSentenceClean(s0);
    if (!clean || isSectionHeadingLine(clean)) return;
    const wc = wordTokens(clean).length;
    if (wc < 4 || wc > 16) return;
    const k = clean.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    const item = { text: clean, src: s0 };
    if (listenSentenceHasAudio(s0) || listenSentenceHasAudio(clean)) strong.push(item);
    else weak.push(item);
  });
  let pool = strong.slice();
  if (pool.length < n) pool = pool.concat(weak);
  if (!pool.length) return [];
  const out = [];
  sample(pool, n).forEach(function (item) {
    const audioText = item.text;
    let audioFile = null;
    try { const la = lineAudioOf(item.src) || lineAudioOf(audioText); if (la && la.src) audioFile = la.src; } catch (e) {}
    const opts = [audioText];
    for (let k = 0; k < 14 && opts.length < 4; k++) {
      const mu = mutateSentence(audioText, model);
      if (mu && opts.indexOf(mu) < 0) opts.push(mu);
    }
    let j = 0;
    while (opts.length < 4 && j < pool.length) {
      const other = pool[j++].text;
      if (other !== audioText && opts.indexOf(other) < 0) opts.push(other);
    }
    if (opts.length >= 3) {
      out.push(mkQ({
        kind: "listen-sent", prompt: "🔊 听句子，选出你听到的句子",
        audio: audioText, audioFile: audioFile || null, options: opts, answer: 0,
        explain: "原句：" + audioText + (model.zhMap && model.zhMap[item.src] ? "\n" + model.zhMap[item.src] : "")
      }));
    }
  });
  return out;
}
/* 听短文答题 */
function genPassage(model, n) {
  const qs = [];
  (model.passages || []).forEach(function (p) {
    p.qs.forEach(function (item) {
      qs.push(mkQ({
        kind: "passage", prompt: item.q, sub: "🎧 短文：" + p.title + (p.audioFile ? "（课本原声）" : "（可反复听）"),
        audio: p.sents.join(" "), audioFile: p.audioFile || null,
        options: item.opts, answer: item.a, explain: item.exp
      }));
    });
    /* 文中句子题 */
    const sents = p.sents.filter(function (s) { const w = wordTokens(s).length; return w >= 5; });
    sample(sents, 1).forEach(function (s) {
      const opts = [s];
      for (let k = 0; k < 10 && opts.length < 4; k++) {
        const mu = mutateSentence(s, model);
        if (mu && opts.indexOf(mu) < 0) opts.push(mu);
      }
      if (opts.length >= 4) {
        qs.push(mkQ({
          kind: "passage", prompt: "短文中出现了哪一个句子？", sub: "🎧 短文：" + p.title,
          audio: p.sents.join(" "), options: opts, answer: 0, explain: "原文：" + s
        }));
      }
    });
  });
  return sample(qs, n);
}
/* 故事判断 */
function genStoryTF(model, n) {
  if (!model.storyTF || !model.storyTF.length) return [];
  return sample(model.storyTF, n).map(function (t) {
    return mkQ({
      /* 自定义课文/内置单元用 s，Unit 3 的内置题库用 s；这里兼容老数据的 t 字段 */
      kind: "tf", prompt: t.s || t.t || "", sub: "根据课文判断对错",
      options: ["✓ 对", "✗ 错"], answer: t.ok ? 0 : 1, explain: t.exp
    });
  });
}
/* 生词本复习题 */
function genSrsReview(items, n) {
  const chosen = sample(items, n);
  const out = [];
  chosen.forEach(function (key, i) {
    const it = SRS.items[key];
    const pool = Object.keys(SRS.items).filter(function (k) { return k !== key; });
    const mode = i % 3;
    if (mode === 0) {
      const others = pickDistinct(pool, 3, function (k) { return SRS.items[k].zh; }, [it.zh]);
      out.push(mkQ({ kind: "srs-e2c", prompt: key, sub: "选出正确的汉语意思（生词本复习）",
        options: [it.zh].concat(others.map(function (k) { return SRS.items[k].zh; })), answer: 0, explain: key + " " + it.zh + (it.ex ? "\n语境：" + it.ex : ""), srsKey: key, srsZh: it.zh }));
    } else if (mode === 1) {
      const others = pickDistinct(pool, 3, function (k) { return k; }, [key]);
      out.push(mkQ({ kind: "srs-c2e", prompt: it.zh, sub: "选出正确的英语（生词本复习）",
        options: [key].concat(others), answer: 0, explain: key + " " + it.zh + (it.ex ? "\n语境：" + it.ex : ""), srsKey: key, srsZh: it.zh }));
    } else {
      const others = pickDistinct(pool, 3, function (k) { return k; }, [key]);
      out.push(mkQ({ kind: "srs-listen", prompt: "🔊 听发音，选出你听到的词", audio: key,
        options: [key].concat(others), answer: 0, explain: key + " " + it.zh + (it.ex ? "\n语境：" + it.ex : ""), srsKey: key, srsZh: it.zh }));
    }
  });
  return out;
}
/* 综合测验 */
function genMixed(model, n) {
  const gens = [
    function () { return genWordE2C(model, 1); },
    function () { return genWordC2E(model, 1); },
    function () { return genPhraseE2C(model, 1); },
    function () { return genPhraseC2E(model, 1); },
    function () { return genGrammar(model, 1); },
    function () { return genCloze(model, 1); },
    function () { return genReorder(model, 1); },
    function () { return genListenWord(model, 1); },
    function () { return genListenSent(model, 1); }
  ];
  if (model.kind === "builtin") {
    gens.push(function () { return genPassage(model, 1); });
    gens.push(function () { return genStoryTF(model, 1); });
    gens.push(function () { return genListenPhrase(model, 1); });
  } else {
    gens.push(function () { return genPassage(model, 1); });
  }
  /* Unit 4：把教材解读的专项练习也混进综合测验，保证「重点」反复练到 */
  if (model.id === "unit4") {
    gens.push(function () { return sample(genPhonicsKeyU4(8), 1); });
    gens.push(function () { return sample(genBeGoingToU4(8), 1); });
    gens.push(function () { return sample(genClozeU4(), 1); });
    gens.push(function () { return sample(genStoryOrderU4(), 1); });
    gens.push(function () { return sample(genQuoteU4(), 1); });
  }
  const out = [];
  let guard = 0;
  const used = {};
  while (out.length < n && guard < n * 8) {
    const g = gens[guard % gens.length];
    guard++;
    const qs = g();
    if (qs && qs.length) {
      const q = qs[0];
      if (!used[q.id]) { used[q.id] = 1; out.push(q); }
    }
  }
  return out;
}

/* ================= 测验运行器 ================= */
/* ---------- 答对后 5 秒自动进入下一题 ---------- */
function quizClearTimer() {
  const z = S.quiz;
  if (z && z.timer) { clearTimeout(z.timer); z.timer = null; }
  const cd = $("#qCountdown");
  if (cd) cd.classList.add("hidden");
}
function quizStartAutoNext() {
  const z = S.quiz;
  if (!z) return;
  quizClearTimer();
  if (!z.autoNext || z.paused) return;
  if (z.i >= z.qs.length - 1) return; /* 最后一题不自动跳，留给"查看结果" */
  let left = 3;
  const cd = $("#qCountdown");
  const num = $("#qCountNum");
  const show = function () {
    if (cd) { cd.classList.remove("hidden"); }
    if (num) num.textContent = left;
  };
  show();
  const tick = function () {
    const zz = S.quiz;
    if (!zz || zz.paused || !zz.autoNext) { quizClearTimer(); return; }
    left--;
    if (left <= 0) {
      quizClearTimer();
      if (S.quiz === zz && zz.i === z.i) nextQuestion();
      return;
    }
    if (num) num.textContent = left;
    z.timer = setTimeout(tick, 1000);
  };
  z.timer = setTimeout(tick, 1000);
}

function startQuiz(title, questions, opts) {
  opts = opts || {};
  if (!questions.length) { toast("题目不足，先去学习一下吧！"); return; }
  S.lastTab = S.tab;
  try { TTS.prefetch(questions.map(function (q) { return q.audioFile; }).filter(Boolean), 6 * 1024 * 1024); } catch (e) {}
  S.quiz = {
    title: title, qs: questions, i: 0, correct: 0, wrong: [],
    regen: opts.regen || null, requeue: opts.requeue || false,
    /* 答对后自动进入下一题；paused 时暂停；answered 记录每题选了什么，供"上一题"回看 */
    autoNext: true, paused: false, timer: null, answered: {}
  };
  renderQuiz();
}
function quizOptionShuffled(q) { return q; }

function renderQuiz() {
  const z = S.quiz;
  const q = z.qs[z.i];
  const view = $("#view");
  if (!q) { return; }
  const total = z.qs.length;
  const pct = Math.round((z.i) / total * 100);
  let h = '<div class="quiz-head"><button class="btn btn-ghost btn-sm" id="quizExit">✕ 退出</button>';
  h += '<div class="quiz-title">' + esc(z.title) + '</div><div class="quiz-count">第 ' + (z.i + 1) + ' / ' + total + ' 题 · 答对 ' + z.correct + '</div></div>';
  h += '<div class="progress"><div class="bar" style="width:' + pct + '%"></div></div>';
  h += '<div class="card quiz-card" id="qcard">';
  h += '<div class="q-prompt">' + esc(q.prompt) + '</div>';
  if (q.sub) h += '<div class="q-sub">' + esc(q.sub) + '</div>';
  if (q.audio) h += '<div class="q-audio"><button class="btn btn-sound" id="qPlay">🔊 播放</button></div>';
  if (q.kind === "reorder") {
    h += '<div class="reorder-ans" id="roAns"></div>';
    h += '<div class="reorder-pool" id="roPool"></div>';
    h += '<div class="q-actions"><button class="btn btn-primary hidden" id="roCheck">检查</button><button class="btn btn-ghost hidden" id="roReset">↺ 重排</button></div>';
  } else {
    h += '<div class="cannon-layer" aria-hidden="true"></div>';
    h += '<div class="cannon-wrap" aria-hidden="true"><div class="cannon"><div class="cannon-barrel"></div><div class="cannon-wheel"></div></div></div>';
    h += '<div class="opts" id="opts">';
    q.options.forEach(function (op, i) {
      h += '<button class="opt" data-i="' + i + '"><span class="opt-key">' + "ABCD"[i] + '</span><span>' + esc(op) + '</span></button>';
    });
    h += '</div>';
  }
  h += '<div class="q-feedback hidden" id="qFb"></div>';
  h += '<div class="q-countdown hidden" id="qCountdown">⏱ <b id="qCountNum">3</b> 秒后自动进入下一题 · 点「暂停」可以停下来看</div>';
  h += '<div class="q-actions hidden" id="qNext">' +
       '<button class="btn btn-ghost" id="btnPrev">← 上一题</button>' +
       '<button class="btn btn-primary" id="btnNext">下一题 →</button>' +
       '<button class="btn btn-ghost" id="btnPause">⏸ 暂停</button>' +
       '</div>';
  h += '</div>';
  view.innerHTML = h;

  $("#quizExit").onclick = function () { quizClearTimer(); stopSpeak(); S.quiz = null; setTab(S.lastTab); };
  const bp = $("#btnPrev");
  if (bp) {
    bp.disabled = z.i <= 0;
    bp.onclick = prevQuestion;
  }
  const bs = $("#btnPause");
  if (bs) {
    bs.onclick = function () {
      z.paused = !z.paused;
      bs.textContent = z.paused ? "▶ 继续" : "⏸ 暂停";
      bs.classList.toggle("btn-primary", z.paused);
      bs.classList.toggle("btn-ghost", !z.paused);
      if (z.paused) {
        quizClearTimer();
        toast("已暂停自动跳题");
      } else if (z.answered[z.i] && z.answered[z.i].ok && !z.answered[z.i].retry) {
        quizStartAutoNext();
        toast("继续自动跳题");
      }
    };
  }
  if (q.audio || q.audioFile) {
    $("#qPlay").onclick = function () { playQuestionAudio(q); };
    if (S.autoSpeak) setTimeout(function () { playQuestionAudio(q); }, 350);
  }
  if (q.kind === "reorder") renderReorder(q);
  else $all("#opts .opt").forEach(function (btn) {
    btn.onclick = function () { chooseOption(q, +btn.getAttribute("data-i")); };
  });

  /* 从"上一题"回来：如果这题已经答完，恢复当时的对错显示 */
  const rec = z.answered[z.i];
  if (rec && rec.done) {
    if (bp) bp.disabled = z.i <= 0;
    restoreAnswered(q, rec);
    const bsx = $("#btnPause");
    if (bsx) bsx.classList.remove("hidden");
  }
}

/* 回看已作答的题目：把结果原样显示，不允许再改 */
function restoreAnswered(q, rec) {
  const z = S.quiz, card = $("#qcard"), fb = $("#qFb");
  if (!card || !fb) return;
  card.setAttribute("data-done", "1");
  if (!rec.ok) card.setAttribute("data-wrong", "1");
  if (q.kind === "reorder") {
    $all("#roPool .chip, #roAns .chip").forEach(function (b) { b.disabled = true; });
    const ck = $("#roCheck"), rs = $("#roReset");
    if (ck) ck.classList.add("hidden");
    if (rs) rs.classList.add("hidden");
  } else {
    $all("#opts .opt").forEach(function (btn, i) {
      btn.disabled = true;
      if (i === q.answer) btn.classList.add("opt-right");
      else if (i === rec.chosen) btn.classList.add("opt-wrong");
    });
  }
  fb.classList.remove("hidden", "fb-retry");
  fb.classList.add(rec.ok ? "fb-ok" : "fb-bad");
  let msg = rec.ok ? "✅ 已答对" : "❌ 已作答";
  if (q.kind !== "reorder" && q.options && q.options[q.answer] != null) msg += " · 正确答案：" + q.options[q.answer];
  if (q.explain) msg += "\n💡 " + q.explain;
  fb.textContent = msg;
  const nx = $("#qNext");
  if (nx) {
    nx.classList.remove("hidden");
    $("#btnNext").textContent = z.i === z.qs.length - 1 ? "查看结果 🏁" : "下一题 →";
    $("#btnNext").onclick = nextQuestion;
  }
}
function renderReorder(q) {
  const pool = $("#roPool"), ans = $("#roAns");
  const picked = [];
  function paint() {
    ans.innerHTML = "";
    pool.innerHTML = "";
    q.tokens.forEach(function (t, i) {
      if (picked.indexOf(i) >= 0) return;
      const c = document.createElement("button");
      c.className = "chip"; c.textContent = t;
      c.onclick = function () { picked.push(i); paint(); };
      pool.appendChild(c);
    });
    picked.forEach(function (i, k) {
      const c = document.createElement("button");
      c.className = "chip chip-ans"; c.textContent = q.tokens[i];
      c.onclick = function () { picked.splice(k, 1); paint(); };
      ans.appendChild(c);
    });
    $("#roCheck").classList.toggle("hidden", picked.length !== q.tokens.length);
    $("#roReset").classList.toggle("hidden", !picked.length);
  }
  $("#roReset").onclick = function () { picked.length = 0; paint(); };
  $("#roCheck").onclick = function () {
    const built = picked.map(function (i) { return q.tokens[i]; }).join(" ");
    const ok = built === q.sentence;
    finishQuestion(q, ok, "你排的句子：" + built + "\n正确语序：" + q.sentence);
  };
  paint();
}
function chooseOption(q, i) {
  const card = $("#qcard");
  if (card.getAttribute("data-done") === "1" || card.getAttribute("data-busy") === "1") return;
  const ok = i === q.answer;
  if (q.kind === "reorder") { finishQuestion(q, ok, null, i); return; }
  const btn = $all("#opts .opt")[i];
  if (!btn) { finishQuestion(q, ok, null, i); return; }
  card.setAttribute("data-busy", "1");
  /* 答对时立刻亮倒计时条：大炮动画要 300ms，先给玩家反馈 */
  const z0 = S.quiz;
  if (ok && z0 && z0.autoNext && !z0.paused && z0.i < z0.qs.length - 1) {
    const cd0 = $("#qCountdown");
    if (cd0) { cd0.classList.remove("hidden"); const n0 = $("#qCountNum"); if (n0) n0.textContent = "3"; }
  }
  fireCannon(btn, function () {
    card.removeAttribute("data-busy");
    finishQuestion(q, ok, null, i);
  });
}
function finishQuestion(q, ok, customMsg, chosenIdx) {
  const card = $("#qcard");
  const z = S.quiz;
  /* 选择题答错不锁卡：显示所选选项的意思，鼓励重试直到答对 */
  const canRetry = !ok && q.kind !== "reorder" && !customMsg && chosenIdx != null;
  const alreadyWrong = card.getAttribute("data-wrong") === "1";
  if (ok) z.correct++;
  else if (!alreadyWrong) { z.wrong.push(q); addWrong(q, z.title); }
  if (!ok) card.setAttribute("data-wrong", "1");
  if (!ok) { card.classList.add("shake"); setTimeout(function () { card.classList.remove("shake"); }, 450); }
  if (!canRetry) card.setAttribute("data-done", "1");
  if (q.srsKey) {
    if (SRS.items[q.srsKey]) { if (ok || !alreadyWrong) srsUpdate(q.srsKey, ok); }
    else if (!ok && !alreadyWrong) srsAdd(q.srsKey, q.srsZh || "", "", "错题自动录入"); /* 错词自动入生词本 */
  }
  const fb = $("#qFb");
  fb.classList.remove("hidden", "fb-ok", "fb-bad", "fb-retry");
  let msg = "";
  if (q.kind === "reorder") {
    $all("#roPool .chip, #roAns .chip").forEach(function (b) { b.disabled = true; });
    $("#roCheck").classList.add("hidden");
    $("#roReset").classList.add("hidden");
    msg = ok ? "✅ 回答正确！\n" + (customMsg || "") : "❌ 再想想！" + (customMsg ? "\n" + customMsg : "");
  } else if (canRetry) {
    const chosenTxt = q.options[chosenIdx] != null ? q.options[chosenIdx] : "";
    $all("#opts .opt").forEach(function (btn, i) {
      if (i === chosenIdx) { btn.disabled = true; btn.classList.add("opt-tried"); }
    });
    msg = "💨 命中「" + chosenTxt + "」，可惜不是正确答案，调整角度再来一次！";
    const hint = meaningHint(q, chosenTxt);
    if (hint) msg += "\n💡 " + hint;
  } else {
    $all("#opts .opt").forEach(function (btn, i) {
      btn.disabled = true;
      if (i === q.answer) btn.classList.add("opt-right");
      else if (i === chosenIdx) btn.classList.add("opt-wrong");
    });
    if (ok) msg = alreadyWrong ? "✅ 答对啦！坚持就是胜利，你很棒！" : "✅ 回答正确！";
    else msg = "❌ " + (customMsg ? customMsg : "正确答案：" + q.options[q.answer]);
    if (ok && customMsg) msg += "\n" + customMsg;
  }
  if (q.explain) msg += "\n💡 " + q.explain;
  /* q.reveal 含正确答案/原句，只在不能重试（最终揭晓）时才展示，避免泄题 */
  if (!canRetry && q.reveal) msg += "\n💡 " + q.reveal;
  if (ok) fb.classList.add("fb-ok");
  else { fb.classList.add("fb-bad"); if (canRetry) fb.classList.add("fb-retry"); }
  fb.textContent = msg;
  if (!ok && (q.audio || q.audioFile)) { setTimeout(function () { playQuestionAudio(q); }, 500); }
  /* 记录本题作答结果，"上一题"回来时能原样恢复 */
  z.answered[z.i] = { ok: ok, chosen: chosenIdx, done: !canRetry };
  /* 答对就立刻亮出倒计时条，不等大炮动画，避免玩家以为没反应 */
  if (ok && !canRetry && z.i < z.qs.length - 1 && z.autoNext && !z.paused) {
    const cdNow = $("#qCountdown");
    if (cdNow) cdNow.classList.remove("hidden");
  }
  const nx = $("#qNext");
  if (canRetry) {
    nx.classList.add("hidden");
    quizClearTimer();
  } else {
    nx.classList.remove("hidden");
    $("#btnNext").textContent = z.i === z.qs.length - 1 ? "查看结果 🏁" : "下一题 →";
    $("#btnNext").onclick = nextQuestion;
    /* 答对（且不是最后一题）→ 3 秒后自动进入下一题 */
    if (ok) quizStartAutoNext();
    else quizClearTimer();
  }
}
function nextQuestion() {
  const z = S.quiz;
  quizClearTimer();
  z.i++;
  if (z.i < z.qs.length) renderQuiz();
  else renderQuizEnd();
}
/* 回到上一题：允许回看，已作答的题目保持结果、不能再改 */
function prevQuestion() {
  const z = S.quiz;
  if (!z || z.i <= 0) { toast("已经是第一题了"); return; }
  quizClearTimer();
  z.i--;
  renderQuiz();
}
function renderQuizEnd() {
  const z = S.quiz;
  const total = z.qs.length;
  const pct = Math.round(z.correct / total * 100);
  const stars = pct >= 90 ? "★★★" : pct >= 70 ? "★★☆" : pct >= 50 ? "★☆☆" : "☆☆☆";
  let h = '<div class="card quiz-end">';
  h += '<div class="qe-stars">' + stars + '</div>';
  h += '<div class="qe-score">' + z.correct + ' / ' + total + '</div>';
  h += '<div class="qe-pct">正确率 ' + pct + '% · ' + esc(z.title) + '</div>';
  const perfect = z.correct >= total; /* 答错后订正做对也算满分（错题仍进订正回顾/错题本） */
  if (perfect) {
    h += '<div class="qe-score-big">100<span>分</span></div>';
    h += '<div class="qe-praise">🏆 你非常棒！全部答对啦！</div>';
  }
  if (z.wrong.length) {
    h += '<div class="qe-wrong"><div class="qe-wrong-title">📝 订正回顾（已自动存入错题本' + (z.requeue ? "，生词进度已回退" : "") + (perfect ? "，重练全对也算满分）" : "）") + '</div>';
    z.wrong.forEach(function (q) {
      h += '<div class="wrong-item"><div class="wi-q">' + esc(q.prompt) + '</div><div class="wi-a">正确答案：' + esc(q.kind === "reorder" ? q.sentence : q.options[q.answer]) + '</div>' + (q.explain ? '<div class="wi-e">' + esc(q.explain) + '</div>' : '') + '</div>';
    });
    h += '</div>';
    if (perfect) h += '<div class="qe-hint">全部订正做对也是 100 分！错题已存入错题本，多练几次就更牢固啦。</div>';
  }
  h += '<div class="q-actions center">';
  h += '<button class="btn btn-ghost" id="qeBack">← 返回</button>';
  if (z.wrong.length) h += '<button class="btn btn-ghost" id="qeWrong">只练错题 (' + z.wrong.length + ')</button>';
  if (z.regen) h += '<button class="btn btn-primary" id="qeAgain">再来一组</button>';
  h += '</div></div>';
  $("#view").innerHTML = h;
  $("#qeBack").onclick = function () { S.quiz = null; setTab(S.lastTab); };
  if ($("#qeAgain")) $("#qeAgain").onclick = function () { z.regen(); };
  if ($("#qeWrong")) $("#qeWrong").onclick = function () {
    const requeued = z.wrong.map(function (q) {
      const c = {}; for (var k in q) c[k] = q[k]; c.srsKey = null; return shuffleOptions(c);
    });
    startQuiz(z.title + " · 错词重现", requeued, { regen: null });
  };
  if (perfect) {
    launchConfetti();
    setTimeout(function () { speak("你非常棒，一百分！"); }, 500);
  }
  if (z.wrong.length && z.requeue) {
    /* 生词复习：错词当天已回退，无需额外处理 */
  }
  /* 表现优秀 → 追加一道脑筋急转弯（输入答案，答对有奖励） */
  const bonus = bonusEligible(z);
  if (bonus) renderRiddleBlock(bonus);
}

/* ---------- 脑筋急转弯加分题 ----------
   条件：一次做满 10 道题，且"一次就答对"≥9 道（首次正确率 ≥90%）。
   注意：因为答错可以重试直到做对，z.correct 最终必然等于总题数，
        所以必须按"首次答对数 = 总题数 - 首次答错数(z.wrong)"来判定。 */
const RIDDLE_PASS = 9, RIDDLE_MIN_Q = 10;
function bonusEligible(z) {
  if (!z || z.isRiddle) return null;
  if (z.qs.length < RIDDLE_MIN_Q) return null;
  const firstTry = z.qs.length - z.wrong.length;
  if (firstTry < RIDDLE_PASS) return null;
  if (typeof RIDDLES === "undefined" || !RIDDLES.length) return null;
  /* 已答过就沿用同一题，避免刷新后换题作弊 */
  if (!z.riddle) {
    z.riddle = RIDDLES[Math.floor(Math.random() * RIDDLES.length)];
    z.riddleDone = false;
    z.riddleGot = false;
  }
  return z.riddle;
}
function normAnswer(s) {
  return String(s == null ? "" : s)
    .replace(/[\s\u3000]/g, "")
    .replace(/[，,。.、！!？?；;：:“”"'‘’（）()《》【】~～\-—_]/g, "")
    .toLowerCase();
}
function riddleCorrect(r, input) {
  const v = normAnswer(input);
  if (!v) return false;
  const pool = [r.a, r.anim].concat(r.aliases || []);
  for (let i = 0; i < pool.length; i++) {
    const p = normAnswer(pool[i]);
    if (!p) continue;
    if (v === p) return true;
    /* 模糊匹配只用于"多字答案"：孩子多写了"因为/是/啊"之类也能算对。
       单字答案（如"树""火""纸"）必须精确相等，否则"树懒""火鸡"这类
       干扰词会被误判为答对。 */
    if (p.length >= 2 && v.length >= 2 && (v.indexOf(p) >= 0 || p.indexOf(v) >= 0)) return true;
  }
  return false;
}
function renderRiddleBlock(r) {
  const box = $("#view .quiz-end");
  if (!box) return;
  const html =
    '<div class="riddle" id="riddleBox">' +
      '<div class="riddle-head">🧠 加分题 · 脑筋急转弯</div>' +
      '<div class="riddle-you">你太厉害了，送你一道脑筋急转弯！</div>' +
      '<div class="riddle-q">' + esc(r.q) + '</div>' +
      '<div class="riddle-opts">' +
        (r.options || []).map(function (o, i) {
          return '<button class="riddle-opt" data-ri="' + i + '">' + esc(o) + '</button>';
        }).join("") +
      '</div>' +
      '<div class="riddle-row">' +
        '<input id="riddleInput" class="riddle-input" type="text" autocomplete="off" ' +
          'autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="在这里输入你的答案">' +
        '<button class="btn btn-primary btn-sm" id="riddleGo">提交</button>' +
      '</div>' +
      '<div class="riddle-fb" id="riddleFb"></div>' +
    '</div>';
  box.insertAdjacentHTML("beforeend", html);

  const input = $("#riddleInput"), fb = $("#riddleFb"), go = $("#riddleGo");
  $all(".riddle-opt", $("#riddleBox")).forEach(function (b) {
    b.onclick = function () {
      input.value = r.options[parseInt(b.getAttribute("data-ri"), 10)];
      input.focus();
    };
  });
  function submit() {
    if (S.quiz && S.quiz.riddleDone) return;
    const ok = riddleCorrect(r, input.value);
    S.quiz.riddleDone = true;
    S.quiz.riddleGot = ok;
    $all(".riddle-opt", $("#riddleBox")).forEach(function (b) { b.disabled = true; });
    input.disabled = true; go.disabled = true;
    if (ok) {
      fb.className = "riddle-fb ok";
      fb.innerHTML = '<div class="riddle-ok">🎉 答对啦！你也是个小机灵鬼！</div>' +
        '<div class="riddle-tip">' + esc(r.tip || "") + '</div>' +
        '<div class="riddle-prize">🏅 奖励：解锁「机灵鬼」勋章（共 ' + riddleWins() + ' 枚）+ 全对星星一颗 ⭐</div>';
      launchConfetti();
      setTimeout(function () { speak("答对啦，你也是个小机灵鬼！"); }, 400);
      awardRiddle();
    } else {
      fb.className = "riddle-fb no";
      fb.innerHTML = '<div class="riddle-no">😄 差一点点～ 标准答案在这里：<b>' + esc(r.a) + '</b></div>' +
        '<div class="riddle-tip">' + esc(r.tip || "") + '</div>';
      setTimeout(function () { speak("答案是，" + r.a + "。" + (r.tip || "")); }, 300);
    }
  }
  go.onclick = submit;
  input.onkeydown = function (e) { if (e.key === "Enter" || e.keyCode === 13) { e.preventDefault(); submit(); } };
  /* 已答过（重进结算页）就直接展示结论 */
  if (S.quiz.riddleDone) {
    input.value = "";
    $all(".riddle-opt", $("#riddleBox")).forEach(function (b) { b.disabled = true; });
    input.disabled = true; go.disabled = true;
    if (S.quiz.riddleGot) {
      fb.className = "riddle-fb ok";
      fb.innerHTML = '<div class="riddle-ok">🎉 你已经答对过啦！</div><div class="riddle-tip">' + esc(r.tip || "") + '</div>';
    } else {
      fb.className = "riddle-fb no";
      fb.innerHTML = '<div class="riddle-no">标准答案：<b>' + esc(r.a) + '</b></div><div class="riddle-tip">' + esc(r.tip || "") + '</div>';
    }
  } else {
    try { input.focus({ preventScroll: true }); } catch (e) { try { input.focus(); } catch (e2) {} }
  }
}
/* 机灵鬼勋章：单独持久化，跨会话累计 */
const K_RIDDLE = "eclass.riddle.v1";
function riddleWins() {
  const d = loadJSON(K_RIDDLE, null);
  return (d && d.wins) || 0;
}
function awardRiddle() {
  const n = riddleWins() + 1;
  try { saveJSON(K_RIDDLE, { wins: n, last: todayISO() }); } catch (e) {}
}

/* ================= 页面渲染 ================= */
const TABS = [
  ["lesson", "📖 课文"], ["words", "🔤 词汇"], ["phrases", "🔗 短语"], ["patterns", "✨ 句式"],
  ["grammar", "📐 语法"], ["listen", "🎧 听力"], ["srs", "📒 生词·错题"], ["test", "📝 综合测验"],
  ["review", "📋 综合复习"], ["chinese", "🏮 语文阅读"], ["game", "🎮 游戏"]
];
/* 管理页不在标签栏：家长入口 = 连点页脚 5 次，或地址栏加 ?admin=1 */
const ADMIN_TAB = ["admin", "⚙️ 管理"];
/* ---------- 📋 综合复习：24 套互动练习（U1–U6）以独立子应用嵌入 ----------
   程序在 review/互动练习.html，配套 24 个音频在 review/assets/audio/。
   用 iframe 隔离，避免它的全局 PAPERS/state 与主程序冲突。 */
/* 沉浸式全屏：进入 iframe 模块时隐藏顶部导航、解除 main 宽度限制 */
function imEnter() { document.body.classList.add("immersive"); }
function imExit() { document.body.classList.remove("immersive"); }
function imBar(title, backHtml) {
  return '<div class="im-bar">' +
    (backHtml || '') +
    '<span class="im-title">' + esc(title) + '</span>' +
    '<button type="button" class="im-btn" id="imShowNav">☰ 显示导航</button>' +
    '</div>';
}
function bindImBar(backId, backFn) {
  const sn = $("#imShowNav");
  if (sn) sn.onclick = function () { imExit(); };
  const bk = backId ? $(backId) : null;
  if (bk && backFn) bk.onclick = backFn;
  const go = $("#imGoFull");
  if (go) go.onclick = function () { imEnter(); window.scrollTo(0, 0); };
}

function renderReviewTab() {
  const view = $("#view");
  const src = "review/互动练习.html?v=" + (typeof APP_VER !== "undefined" ? APP_VER : "20261229e");
  view.innerHTML =
    imBar("📋 综合复习 · U1–U6 互动练习（24 套）",
      '<button type="button" class="im-btn" id="imBack">← 退出</button>') +
    '<div class="tab-head card"><div class="tab-title">📋 综合复习 · U1–U6 互动练习（24 套）' +
    '<button class="btn btn-primary btn-sm im-go" id="imGoFull">⛶ 全屏阅读</button></div>' +
    '<div class="hint">外研版五年级上册六个单元、每单元 4 套练习（单词专项 A/B + 综合 A/B），共 600 题。' +
    '含听力、语音、词汇、语法、阅读，交卷自动批改并显示解析。听力用配套真人音频，建议开声音。</div></div>' +
    '<div class="rv-wrap"><iframe id="reviewFrame" class="rv-frame" src="' + src + '" ' +
    'title="综合复习互动练习" allow="autoplay" loading="lazy"></iframe></div>' +
    '<div class="hint rv-foot" style="margin-top:8px">如果练习内容没有出现，请确认 <b>review/</b> 目录完整（1 个 html + 24 个 mp3），并强制刷新浏览器。</div>';
  bindImBar("#imBack", function () { const rf = $("#reviewFrame"); if (rf) rf.src = "about:blank"; S.cnIssue = null; setTab("lesson"); });
  imEnter();
}

/* ---------- 🏮 语文阅读：童趣电子版期刊（每期 = 独立离线子应用，iframe 嵌入） ----------
   每期一个目录 chinese/qN/index.html（卡片列表 + 弹窗正文 + 逐篇朗读 + 原刊扫描对照）。
   CN_ISSUES 追加新期即可扩容。 */
const CN_ISSUES = [
  { dir: "chinese/q1", name: "第 01 期 · 童趣", emoji: "📜", n: 15,
    desc: "历史文化 · 自然科普 · 诗人故事：卜天寿的作业、桑树与古人衣料、奇妙的声学建筑、藏在成语中的乐器……" },
  { dir: "chinese/q2", name: "第 02 期 · 祖父的园子", emoji: "👩‍🦰", n: 18,
    desc: "萧红与《呼兰河传》专刊：萧红的朋友、大自然的伪装者、进口美食与麒麟、古人的颜色词、我和春天只隔一个园子……" },
  { dir: "chinese/q3", name: "第 03 期 · 月是故乡明", emoji: "🌕", n: 18,
    desc: "季羡林专刊：一个自由自在身、月震与月亮的秘密、苏轼与西湖、赏月胜地、跟着古人去赏月、离乡为什么要背井、乡愁……" },
  { dir: "chinese/q4", name: "第 04 期 · 梅花魂", emoji: "🌸", n: 18,
    desc: "梅花魂专刊：饱读诗书读什么书、一部《尚书》一世守护、岁寒三友、世界长城、古人画梅、林逋以梅为妻、故都的秋……" }
];
function renderChineseTab() {
  const view = $("#view");
  const iss = S.cnIssue && CN_ISSUES[S.cnIssue - 1];
  if (!iss) {
    let h = '<div class="tab-head card"><div class="tab-title">🏮 语文阅读 · 童趣电子版</div>' +
            '<div class="hint">原版期刊电子化：点击卡片阅读全文，<b>原版插图穿插</b>、<b>逐篇朗读音频</b>，正文里可对照课本原页。点开即可离线使用。</div></div>';
    h += '<div class="cn-grid">';
    CN_ISSUES.forEach(function (it, i) {
      h += '<button type="button" class="card cn-card" data-cn="' + (i + 1) + '" style="--c:#fff0d2">' +
           '<div class="card-emoji">' + it.emoji + '</div>' +
           '<div class="card-num">第 ' + (i + 1) + ' 期</div>' +
           '<div class="card-title">' + esc(it.name) + '</div>' +
           '<div class="cn-desc">' + esc(it.desc) + '</div>' +
           '<div class="card-foot">' + it.n + ' 篇文章 · 点开阅读 →</div></button>';
    });
    h += '</div>';
    view.innerHTML = h;
    $all("[data-cn]", view).forEach(function (b) {
      b.onclick = function () { S.cnIssue = +b.getAttribute("data-cn"); renderChineseTab(); };
    });
    imExit();
    window.scrollTo(0, 0);
    return;
  }
  const src = iss.dir + "/index.html?v=" + (typeof APP_VER !== "undefined" ? APP_VER : "20261229e");
  const title = iss.emoji + ' ' + iss.name;
  view.innerHTML =
    imBar(title, '<button type="button" class="im-btn" id="imBack">← 期列表</button>') +
    '<div class="tab-head card"><div class="tab-title">' + esc(title) +
    '<button class="btn btn-ghost btn-sm" id="cnBack" style="float:right">← 返回期列表</button>' +
    '<button class="btn btn-primary btn-sm im-go" id="imGoFull">⛶ 全屏阅读</button></div>' +
    '<div class="hint">' + esc(iss.desc) + '</div></div>' +
    '<div class="rv-wrap"><iframe id="cnFrame" class="rv-frame" src="' + src + '" ' +
    'title="语文阅读' + esc(iss.name) + '" allow="autoplay" loading="lazy"></iframe></div>';
  bindImBar("#imBack", function () { S.cnIssue = null; imExit(); renderChineseTab(); });
  const bk = $("#cnBack");
  if (bk) bk.onclick = function () { S.cnIssue = null; imExit(); renderChineseTab(); };
  imEnter();
  window.scrollTo(0, 0);
}

function setTab(t) {
  stopSpeak();
  imExit();
  const wasAdmin = (S.tab === "admin");
  if (S.tab === "game" && t !== "game") { GAME.running = false; GAME.phReady = false; gameStopTimer(); monStop(); escCleanup(); }
  if (S.tab === "lesson" && t !== "lesson") { lessonStopMedia(); S.lessonMode = null; }
  if (S.tab === "review" && t !== "review") { const rf = $("#reviewFrame"); if (rf) rf.src = "about:blank"; }
  if (S.tab === "chinese" && t !== "chinese") { const cf = $("#cnFrame"); if (cf) cf.src = "about:blank"; }
  S.tab = t;
  /* 进出管理页时导航栏要重建：管理标签只在管理页里出现 */
  if (wasAdmin !== (t === "admin")) { renderTabs(); syncAdminChrome(); }
  $all(".tab").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-tab") === t); });
  const view = $("#view");
  view.innerHTML = '<div class="loading">加载中…</div>';
  try {
    if (t === "lesson") renderLessonTab();
    else if (t === "words") renderWordsTab();
    else if (t === "phrases") renderPhrasesTab();
    else if (t === "patterns") renderPatternsTab();
    else if (t === "grammar") renderGrammarTab();
    else if (t === "listen") renderListenTab();
    else if (t === "srs") renderStudyBoxTab();
    else if (t === "test") renderTestTab();
    else if (t === "review") renderReviewTab();
    else if (t === "chinese") renderChineseTab();
    else if (t === "game") renderGameTab();
    else if (t === "admin") renderAdminTab();
    if (typeof window !== "undefined") window.__appStarted = true;
  } catch (e) {
    view.innerHTML = '<div class="card">出错了：' + esc(e.message) + '</div>';
  }
  window.scrollTo(0, 0);
}

function speakBtn(text, isWord) {
  /* 有原声/真人音频就打个标记，孩子能看出这个按钮放的是课本录音 */
  const la = lineAudioOf(text);
  let hasReal = !!la;
  if (!hasReal && isWord) {
    const m = currentModel();
    const low = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
    hasReal = ((m && m.words) || []).some(function (w) {
      return String(w.en || "").toLowerCase().replace(/\s+/g, " ").trim() === low && w.audio && (w.audio.word || w.audio.alt);
    });
  }
  return '<button class="btn-sound' + (hasReal ? " has-orig" : "") +
         '" data-say="' + esc(text) + '"' + (isWord ? ' data-word="1"' : "") +
         (hasReal ? ' title="播放课本原声"' : "") + '>🔊</button>';
}
function playFileBtn(path, icon) {
  return '<button class="btn-sound" data-playfile="' + esc(path) + '">' + (icon || "📻") + '</button>';
}
/* 统一入口：有原声就放原声片段，放不出来就回落 TTS（绝不静默） */
/* 合成音该念什么：把行首的"说话人："去掉。
   课本对话行是 "Mum: The dress is too small for you."，
   页面只显示引号里的那句话，但如果直接把整行交给 TTS，
   会念成 "Mum colon The dress…"——听到的和看到的就对不上了。
   原声片段本身不含说话人（录音里不会念"妈妈说"），所以两边一致。 */
function ttsTextOf(text) {
  const t = String(text == null ? "" : text);
  /* 支持多个说话人：Mum / Mum Bird / Amy & Sam / Daming and Sam */
  const m = /^\s*((?:[A-Z][A-Za-z]*(?:\s*(?:&|and|,)?\s*)?){1,3})\s*[:：]\s*(.+)$/.exec(t);
  if (m && m[2] && /[A-Za-z]/.test(m[2])) return m[2].trim();
  return t;
}
function speakOrPlay(text, opts) {
  const la = lineAudioOf(text);
  if (la) {
    let started = false;
    try {
      started = playAudioRange(la.src, la.start, la.end, function () {
        /* 原声坏了（比如 blob 已失效）→ 立刻用合成音顶上 */
        speak(ttsTextOf(text), opts);
      });
    } catch (e) { started = false; }   /* 原声播放抛异常（iOS 常见）→ 落到下面的合成音兜底 */
    if (started) {
      if (opts && opts.onend) {
        const dur = Math.max(0.4, (la.end || 0) - (la.start || 0));
        setTimeout(opts.onend, dur * 1000 / Math.max(0.5, S.rate) + 120);
      }
      return true;
    }
  }
  speak(ttsTextOf(text), opts);
  return false;
}
/* 单词的美式音标（来自 data.js 的 IPA_US） */
function ipaOf(en) {
  try {
    const k = String(en || "").trim();
    if (typeof IPA_US === "undefined" || !IPA_US) return "";
    if (IPA_US[k]) return IPA_US[k];
    const low = k.toLowerCase();
    const keys = Object.keys(IPA_US);
    for (let i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === low) return IPA_US[keys[i]];
    return "";
  } catch (e) { return ""; }
}

/* 是否 iOS/iPadOS（Safari 对"手势外"的媒体/语音更严格） */
function isIOS() {
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1) return true;  /* iPadOS 桌面模式 */
  return false;
}
/* 单词卡专用：优先真人朗读；iOS 且真人音频尚未缓存时，直接在手势内用合成音，
   避免"先等文件超时、再回退 TTS 却已被挡"的双重静音。 */
function speakWordOrPlay(text) {
  const m = currentModel();
  const low = String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
  let w = null;
  ((m && m.words) || []).some(function (x) {
    if (String(x.en || "").toLowerCase().replace(/\s+/g, " ").trim() === low) { w = x; return true; }
    return false;
  });
  if (!w) {
    ((m && m.phrases) || []).some(function (x) {
      if (String(x.en || "").toLowerCase().replace(/\s+/g, " ").trim() === low) { w = x; return true; }
      return false;
    });
  }
  const file = w && w.audio && (w.audio.word || w.audio.alt);
  if (file) {
    /* 已预取到内存（blob）→ 直接放，音质最好且不依赖网络 */
    if (TTS._blobs && TTS._blobs[file]) {
      TTS.playFile(file, { fallback: function () { speakOrPlay(text); } });
      return true;
    }
    /* iOS：未经预取的文件走慢隧道常加载不出；手势内直接合成音保证"点了就响" */
    if (isIOS()) { speakOrPlay(text); return true; }
    TTS.playFile(file, { fallback: function () { speakOrPlay(text); } });
    return true;
  }
  return speakOrPlay(text);
}
function bindSpeakBtns(root) {
  $all("[data-say]", root).forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-say");
      /* 词汇/短语卡（带 data-word）走真人单词音频，其他句子走原声/合成音 */
      if (b.getAttribute("data-word") === "1") speakWordOrPlay(t);
      else speakOrPlay(t);
    };
  });
  $all("[data-playfile]", root).forEach(function (b) {
    b.onclick = function () { TTS.playFile(b.getAttribute("data-playfile")); };
  });
}


/* ==================== 情景剧场：课文页面图 + 取景 + 对话 ==================== */
const K_SCENES = "eclass.scenes.v1";
const PAGE_W = 1100, PAGE_H = 1545;   // 页面图尺寸（决定取景框纵横比）

function sceneSavedMap() { return loadJSON(K_SCENES, {}); }
function sceneRegion(sc) {
  const saved = sceneSavedMap()[sc.id];
  return (Array.isArray(saved) && saved.length === 4) ? saved : sc.region;
}
function sceneCands(sc) {
  const cur = sceneRegion(sc).join(",");
  const all = [sceneRegion(sc)].concat(sc.cands || []);
  const out = [];
  const seen = {};
  all.forEach(function (r) {
    const k = r.join(",");
    if (seen[k]) return;
    seen[k] = 1;
    out.push(r);
  });
  return out;
}
function regionAspect(r) {
  const w = Math.max(0.5, r[2]), h = Math.max(0.5, r[3]);
  return (w / h) * (PAGE_W / PAGE_H);
}
/* 把取景框微调成指定宽高比：只多看到一点页面，绝不出现留白 */
function fitRegion(r, target) {
  const px = r[0] / 100 * PAGE_W, py = r[1] / 100 * PAGE_H;
  const pw = Math.max(1, r[2] / 100 * PAGE_W), ph = Math.max(1, r[3] / 100 * PAGE_H);
  let W = pw, H = pw / target;
  if (H < ph) { H = ph; W = ph * target; }
  if (W > PAGE_W) { W = PAGE_W; H = W / target; }
  if (H > PAGE_H) { H = PAGE_H; W = H * target; }
  let X = px - (W - pw) / 2, Y = py - (H - ph) / 2;
  X = Math.max(0, Math.min(PAGE_W - W, X));
  Y = Math.max(0, Math.min(PAGE_H - H, Y));
  return [Number((X / PAGE_W * 100).toFixed(2)), Number((Y / PAGE_H * 100).toFixed(2)),
          Number((W / PAGE_W * 100).toFixed(2)), Number((H / PAGE_H * 100).toFixed(2))];
}
/* 舞台用的最终取景：宽高比落在舒适区间，保证铺满不露白 */
function stageRegion(r) {
  const target = Math.min(2.05, Math.max(0.95, regionAspect(r)));
  return { region: fitRegion(r, target), aspect: target };
}
/* 用 CSS 背景裁出取景框内的画面 */
function cropBg(img, r) {
  /* 没有上传图片时画一个柔和的占位色，避免空白或 404 */
  if (!img) return "background:linear-gradient(135deg,#eef4ff,#e6f0ff 45%,#f4f8ff);";
  const w = Math.max(0.5, r[2]), h = Math.max(0.5, r[3]);
  const size = (10000 / w).toFixed(2) + "% auto";
  const px = w >= 99.5 ? 0 : (r[0] / (100 - w)) * 100;
  const py = h >= 99.5 ? 0 : (r[1] / (100 - h)) * 100;
  return "background-image:url('" + img + "');background-size:" + size +
         ";background-position:" + px.toFixed(2) + "% " + py.toFixed(2) + "%;background-repeat:no-repeat;";
}
function scenePageUrl(sc) {
  const m = currentModel();
  /* 上传的课程可能给每个情景单独绑图（sc.pageImg）；其次是按页号的映射 */
  const pages = (m && m.scenePages && Object.keys(m.scenePages).length) ? m.scenePages : SCENE_PAGES;
  const own = sc && (sc.pageImg || pages[sc.page]);
  if (own) return own;
  /* 上传课程但没传图：返回空串，渲染层会画占位框而不是 404 图 */
  if (m && m.kind !== "builtin") return "";
  return pages.p01 || SCENE_PAGES.p01;
}
/* 小图变体：t = 缩略图（导轨/气泡，约 33KB），h = 中图（舞台主图）；
   大页面图只在取景器/全页/大屏时才加载，避免 iPad 一次性解码十几张 1100×1545 图 */
/* ===== 单元数据按需加载：units.js 约 46KB，默认 Unit3 用不到 ===== */
let _unitsState = 0;   /* 0 未加载 / 1 加载中 / 2 就绪 */
let _unitsQ = [];
function unitsReady() { return typeof UNIT4_TEXT !== "undefined"; }
function ensureUnits(cb) {
  if (unitsReady()) { if (cb) { try { cb(); } catch (e) { console.error(e); } } return; }
  if (cb) _unitsQ.push(cb);
  if (_unitsState === 1) return;
  _unitsState = 1;
  var ref = document.querySelector('script[src*="app.min.js"]') || document.querySelector('script[src*="app.js"]');
  var url = (ref && ref.src) ? ref.src.replace(/app(\.min)?\.js(\?.*)?$/, function (m, a, q) { return "units.min.js" + (q || ""); }) : "units.min.js";
  var el = document.createElement("script");
  el.src = url;
  el.onload = function () {
    _unitsState = 2;
    var q = _unitsQ; _unitsQ = [];
    q.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
  };
  el.onerror = function () { _unitsState = 0; _unitsQ = []; try { toast("单元数据加载失败，请检查网络后重试"); } catch (e) {} };
  document.head.appendChild(el);
}

/* 是否支持 WebP（现代浏览器都支持；老 Safari 回退到 jpg） */
const SUPPORTS_WEBP = (function () {
  try { var c = document.createElement("canvas"); c.width = c.height = 1;
        return c.toDataURL("image/webp").indexOf("data:image/webp") === 0; }
  catch (e) { return false; }
})();
function pageVariant(url, v) {
  if (!v) return url;
  /* 内置课本页面图都有 h/ t/ 两档小图（iPad 一次解码十几张大图会卡）：
     scenes/unit3_p01.jpg       → scenes/h/unit3_p01.jpg
     scenes/unit4/Unit4_p01.jpg → scenes/unit4/h/Unit4_p01.jpg
     家长上传的图片没有小图，原样返回。 */
  const u3 = url.replace(/^(.*\/)unit3_(p\d+)\.jpg$/, "$1" + v + "/unit3_$2.jpg");
  if (u3 !== url) return webpIf(u3);
  return webpIf(url.replace(/^(.*\/)(Unit\d+_p\d+\.jpg)$/, "$1" + v + "/$2"));
}
/* 有 WebP 版本就优先用（内置小图都有 .webp 同源文件），省 40%~50% 流量 */
function webpIf(u) {
  if (SUPPORTS_WEBP && /\.jpg$/.test(u)) return u.replace(/\.jpg$/, ".webp");
  return u;
}
function sceneUrl(sc, v) { return pageVariant(scenePageUrl(sc), v); }
function bigScreen() {
  return typeof window !== "undefined" && window.innerWidth >= 900 &&
         !(window.matchMedia && window.matchMedia("(max-width: 720px)").matches);
}
/* 插图块的宽高比（用于占位，防止加载抖动） */
function shotAspect(shot) {
  const w = Math.max(0.4, shot[2]), h = Math.max(0.4, shot[3]);
  return Math.min(2.2, Math.max(0.75, (w / h) * (PAGE_W / PAGE_H)));
}
/* 按句配图：均衡分配该场景的插图块（正反序交替，避免连续重复） */
function sceneShotFor(sc, idx) {
  const blocks = (sc.shots && sc.shots.length) ? sc.shots
    : (sc.cands && sc.cands.length ? [sc.region] : [sc.region]);
  if (blocks.length === 1) return blocks[0];
  /* 纯循环交替：保证相邻两句配图一定不同 */
  return blocks[idx % blocks.length];
}

/* 说话人外观：内置课用 SCENE_SPEAKERS；上传课的人名不在表里，就按名字生成稳定的配色 */
const SPK_PALETTE = [
  { emoji: "🙂", color: "#1d4ed8", bg: "#e8f0ff" },
  { emoji: "😊", color: "#0f766e", bg: "#e6fbf6" },
  { emoji: "😃", color: "#b45309", bg: "#fff4e5" },
  { emoji: "🙋", color: "#7c3aed", bg: "#f3ecff" },
  { emoji: "😉", color: "#be123c", bg: "#ffe9ef" },
  { emoji: "🧒", color: "#0369a1", bg: "#e5f6ff" }
];
function speakerStyle(name) {
  const nm = String(name || "");
  if (typeof SCENE_SPEAKERS !== "undefined" && SCENE_SPEAKERS[nm]) return SCENE_SPEAKERS[nm];
  let h = 0;
  for (let i = 0; i < nm.length; i++) h = (h * 31 + nm.charCodeAt(i)) % 9973;
  return SPK_PALETTE[h % SPK_PALETTE.length];
}
function speakersOf(sc) {
  const m = currentModel();
  return (m && m.speakers && Object.keys(m.speakers).length) ? m.speakers : SCENE_SPEAKERS;
}
function speakerOf(sc, idx, en) {
  if (/^[a-c]\.\s/.test(en)) return "选项";
  if (sc.sec === 6 && idx >= 4) return "建议";
  const m = /^([A-Z][A-Za-z]*(?: & [A-Z][A-Za-z]*)?|Mum Bird|Dad Dog):\s*/.exec(en);
  if (m && speakersOf(sc)[m[1]]) return m[1];
  return "旁白";
}
function splitSpeaker(sc, idx, en) {
  const sp = speakerOf(sc, idx, en);
  if (sp === "旁白" || sp === "选项" || sp === "建议") return { sp: sp, text: en };
  return { sp: sp, text: en.replace(/^[^:]{1,20}:\s*/, "") };
}
function sceneDialogue(sc) {
  const m = currentModel();
  const units = (m && m.unitText && m.unitText.length) ? m.unitText : UNIT_TEXT;
  const sec = units[sc.sec] || { lines: [] };
  const src = sc.customLines || (sec.lines || []);
  return sc.lines.map(function (i) {
    const l = (sc.customLines ? { en: src[i] || "", zh: "" } : (sec.lines[i] || { en: "", zh: "" }));
    const parts = splitSpeaker(sc, i, l.en);
    return { i: i, sp: parts.sp, en: parts.text, full: l.en, zh: l.zh || "" };
  });
}

/* 课文页的页面图懒加载观察器（滚动到附近才解码大图，iPad 才不会卡） */
let _cropObserver = null;
function lazyCrops(root) {
  const els = $all(".line-thumb[data-page], .sec-hero[data-page]", root);
  if (!els.length) return;
  function draw(el) {
    if (el.getAttribute("data-drawn")) return;
    el.setAttribute("data-drawn", "1");
    const r = String(el.getAttribute("data-region")).split(",").map(Number);
    const v = el.classList.contains("sec-hero") ? "h" : "t";
    el.style.cssText = cropBg(pageVariant(el.getAttribute("data-page"), v), r);
  }
  if (typeof IntersectionObserver === "undefined") { els.forEach(draw); return; }
  els.forEach(function (el) {
    el._draw = draw;
    _cropObserver.observe(el);
  });
}
function initCropObserver() {
  if (typeof IntersectionObserver === "undefined") return;
  _cropObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      _cropObserver.unobserve(en.target);
      if (en.target._draw) en.target._draw(en.target);
    });
  }, { rootMargin: "300px 0px" });
}

/* 朗读一个段落（成段语音）：把这段里所有句子的原声合成一个区间；
   没有原声就整段交给合成音，避免一句一句读得零碎。 */
function playParagraph(key) {
  const m = currentModel();
  const parts = String(key || "").split(":");
  const si = +parts[0], pi = +parts[1];
  const sec = (m.unitText || [])[si];
  if (!sec) return;
  const paras = (sec.paras && sec.paras.length) ? sec.paras : [sec.lines];
  const para = paras[pi] || [];
  const texts = [];
  let speakable = 0, mapped = 0;
  let src = null, start = Infinity, end = -Infinity, openEnd = false;
  para.forEach(function (l) {
    const t = ttsTextOf(l.en);
    if (t && /[A-Za-z]/.test(t)) { texts.push(t); speakable++; }
    const la = lineAudioOf(l.en);
    if (!la || !la.src) return;
    mapped++;
    if (!src) src = la.src;
    if (la.src !== src) return;             /* 跨音频的段落，只取同一段 */
    start = Math.min(start, la.start || 0);
    if (la.end == null) openEnd = true;
    else end = Math.max(end, la.end);
  });
  /* 覆盖度校验：只有这段里"大部分句子都有原声"时才放原声。
     否则会出现"文字是三句、声音只念一句"——正是之前用户抱怨的对不上。
     覆盖不足时整段交给合成音，保证听到的和看到的一致。 */
  const cover = speakable ? mapped / speakable : 0;
  /* 时长合理性：一句话大概 0.65 秒/词。若区间比这长太多，说明这段里有句子
     被错配到了远处的音频（会出现"7 个词放 60 秒"），宁可整段用合成音。 */
  const wordCount = texts.reduce(function (a, t) { return a + t.split(/\s+/).filter(Boolean).length; }, 0);
  const maxDur = wordCount * 0.65 * 2 + 3;
  const durOk = !isFinite(end) || (end - start) <= maxDur;
  if (src && isFinite(start) && cover >= 0.6 && durOk) {
    const playEnd = openEnd ? null : (end > start ? end : null);
    playAudioRange(src, start, playEnd, function () {
      if (texts.length) speak(texts.join(" "));
    });
    return;
  }
  if (texts.length) speak(texts.join(" "));
}

/* ---- 课文 ---- */
/* 已上传视频+课件的单元：课文页 = 简洁双入口，点选后沉浸式全屏 */
const UNIT_LESSON = {
  unit1: { title: "Unit 1 What's on your plate?", emoji: "🍽️",
    video:  { ico: "🎬", label: "教学视频", file: "unit1_video/video.mp4",  desc: "10 分钟精讲 · 食物与健康饮食" },
    slides: { ico: "📖", label: "课堂课件", file: "unit1_slides/index.html", desc: "同步讲解 · 课文高亮 · 重点笔记 · 点读" } },
  unit2: { title: "Unit 2 A green life", emoji: "🌿",
    video:  { ico: "🎬", label: "教学视频", file: "unit2_video/video.mp4",  desc: "10 分钟精讲 · 环保与绿色生活" },
    slides: { ico: "📖", label: "课堂课件", file: "unit2_slides/index.html", desc: "同步讲解 · 课文高亮 · 重点笔记 · 点读" } },
  unit3: { title: "Unit 3 Happy together", emoji: "🤝",
    video:  { ico: "🎬", label: "教学视频", file: "unit3_video/video.mp4",  desc: "13 分钟精讲 · 友谊与朋友相处" },
    slides: { ico: "📖", label: "课堂课件", file: "unit3_slides/index.html", desc: "同步讲解 · 课文高亮 · 重点笔记 · 点读" } },
  unit4: { title: "Unit 4 A better me", emoji: "🌟",
    video:  { ico: "🎬", label: "教学视频", file: "unit4_video/video.mp4",  desc: "14 分钟精讲 · 目标计划与自我提升" },
    slides: { ico: "📖", label: "课堂课件", file: "unit4_slides/index.html", desc: "同步讲解 · 课文高亮 · 重点笔记 · 点读" } },
  unit5: { title: "Unit 5 Look into the future", emoji: "🔭",
    video:  { ico: "🎬", label: "教学视频", file: "unit5_video/index.html",  desc: "11 分钟精讲 · 四会词 / 语音 / 对话 / 课堂小测" },
    slides: { ico: "📖", label: "课堂课件", file: "unit5_slides/index.html", desc: "22 段同步讲解 · 课文高亮 · 重点笔记 · 点读" } },
  unit6: { title: "Unit 6 Enjoy the festivals", emoji: "🏮",
    video:  { ico: "🎬", label: "教学视频", file: "unit6_video/index.html",  desc: "9 分钟精讲 · 词汇 / 语音 / 对话 / 课堂小测" },
    slides: { ico: "📖", label: "课堂课件", file: "unit6_slides/index.html", desc: "同步讲解 · 课文高亮 · 重点笔记 · 点读" } }
};
function lessonStopMedia() {
  const f = $("#lessonFrame"); if (f) f.src = "about:blank";
  const v = $("#lessonMedia");
  if (v) { try { v.pause(); } catch (e) {} v.removeAttribute("src"); v.load(); }
}

function renderLessonTab() {
  if (!S.custom && UNIT_LESSON[S.unit]) {
    const cfg = UNIT_LESSON[S.unit];
    const view = $("#view");
    const mode = S.lessonMode;
    if (!mode || !cfg[mode]) {
      S.lessonMode = null;
      imExit();
      const card = function (k, bg, bd, sh, tag) {
        const it = cfg[k];
        return '<button type="button" class="ls-card" data-mode="' + k + '" style="--ls-bg:' + bg + ';--ls-bd:' + bd +
               ';--ls-sh:' + sh + ';--ls-tag:' + tag + '">' +
               '<div class="ls-ico">' + it.ico + '</div>' +
               '<div class="ls-kind">' + esc(it.label) + '</div>' +
               '<div class="ls-title">' + esc(cfg.title) + '</div>' +
               '<div class="ls-desc">' + esc(it.desc) + '</div>' +
               '<span class="ls-go">全屏' + (k === "video" ? "观看" : "学习") + ' →</span></button>';
      };
      view.innerHTML =
        '<div class="ls-hero"><div class="ls-eyebrow">📖 课文 · 两种学习方式</div>' +
        '<h2>' + cfg.emoji + ' ' + esc(cfg.title) + '</h2>' +
        '<p>任选一种，全屏学习；手机横屏观看视频更清晰</p></div>' +
        '<div class="ls-cards">' +
        card("video", "#fff8ef", "#ffd9b0", "#ffecd8", "#e8732a") +
        card("slides", "#f2f5ff", "#c9d6ff", "#e4ebff", "#4a63e8") +
        '</div>';
      $all("[data-mode]", view).forEach(function (b) {
        b.onclick = function () { S.lessonMode = b.getAttribute("data-mode"); renderLessonTab(); };
      });
      window.scrollTo(0, 0);
      return;
    }
    const it = cfg[mode];
    const isMp4 = /\.mp4(?:\?|$)/i.test(it.file);
    const src = isMp4 ? (it.file + "?v=" + (typeof APP_VER !== "undefined" ? APP_VER : "20261229e"))
                      : (it.file + "?v=" + (typeof APP_VER !== "undefined" ? APP_VER : "20261229e"));
    const media = isMp4
      ? '<div class="rv-wrap rv-video"><video id="lessonMedia" class="rv-video-el" src="' + src +
        '" controls playsinline preload="metadata"></video></div>'
      : '<div class="rv-wrap"><iframe id="lessonFrame" class="rv-frame" src="' + src + '" ' +
        'title="' + esc(cfg.title + " " + it.label) + '" allow="autoplay; fullscreen" loading="lazy"></iframe></div>';
    view.innerHTML =
      imBar("📖 " + cfg.title + " · " + it.label,
        '<button type="button" class="im-btn" id="imBack">← 返回</button>') + media;
    bindImBar("#imBack", function () { lessonStopMedia(); S.lessonMode = null; imExit(); renderLessonTab(); });
    imEnter();
    return;
  }
  const m = currentModel();
  const view = $("#view");
  let h = '<div class="lesson-head card">';
  h += '<div class="lesson-title">' + esc(m.title) + '</div>';
  h += '<div class="lesson-tools">';
  const hasSecs = !!(m.unitText && m.unitText.length);
  if (hasSecs) {
    h += '<label class="switch"><input type="checkbox" id="zhToggle" ' + (S.showZh ? "checked" : "") + '> 显示中文</label>';
    h += '<button class="btn btn-ghost btn-sm" id="readAll">🎧 全文连读</button>';
    h += '<button class="btn btn-ghost btn-sm" id="stopAll">⏹ 停止</button>';
    if (m.storyTF && m.storyTF.length) h += '<button class="btn btn-ghost btn-sm" id="tfQuiz">✓✗ 课文判断</button>';
  } else {
    h += '<button class="btn btn-ghost btn-sm" id="stopAll">⏹ 停止朗读</button>';
  }
  h += '</div></div>';

  if (hasSecs) {
    const trackList = (m.tracks && m.tracks.length) ? m.tracks : (typeof TEXTBOOK_TRACKS !== "undefined" ? TEXTBOOK_TRACKS : []);
    const sceneSrc = (m.scenes && m.scenes.length) ? m.scenes : (typeof SCENES !== "undefined" ? SCENES : []);
    /* 板块 → 整段原声：按章节名找对应的那段音频（不再用"第几段"下标硬对，
       否则课文/Get ready 这类没音频的板块会挂上错的原声）。 */
    const SEC_SEG_KEY = { "Start up · 故事": "start_up", "Speed up · 短文": "speed_up", "Fuel up · 韵诗/听力": "fuel_up_1" };
    const segTracks = trackList.filter(function (t) { return !t.isWordFile; });
    m.unitText.forEach(function (sec, si) {
      const wantKey = SEC_SEG_KEY[sec.title];
      const tb = wantKey ? segTracks.find(function (t) { return timelineKeyOf(t.file || "") === wantKey; }) : null;
      const scn = sceneSrc.find(function (x) { return x.sec === si; });
      h += '<div class="card sec"><div class="sec-title">' + sec.icon + " " + esc(sec.title);
      if (tb) h += ' <button class="btn-sound tb-btn" data-playfile="' + esc(tb.file) + '" title="' + esc(tb.title + " · " + tb.dur) + '">📻 课本原声 ' + esc(tb.dur) + '</button>';
      h += '</div>';
      /* 课本页面图保留一张做背景参考（不再是"情景剧场"） */
      if (scn && scenePageUrl(scn)) {
        h += '<div class="sec-hero" data-page="' + esc(scenePageUrl(scn)) + '" data-region="0,0,100,100"></div>';
      }
      /* 按段落呈现：一段一个 🔊，读的是整段（成段语音），不再一句一个按钮 */
      const paras = (sec.paras && sec.paras.length) ? sec.paras : [sec.lines];
      paras.forEach(function (para, pi) {
        if (!para || !para.length) return;
        h += '<div class="para-block">';
        h += '<button class="btn-sound para-play" data-para="' + si + ':' + pi + '" title="朗读这一段">🔊</button>';
        para.forEach(function (l) {
          const cls = l.q ? "line q-line" : "line";
          h += '<div class="' + cls + '">';
          h += '<span class="line-body"><span class="line-en"><span>' + esc(l.en) + '</span></span>';
          if (S.showZh && l.zh) h += '<span class="line-zh">' + esc(l.zh) + '</span>';
          h += '</span></div>';
        });
        h += '</div>';
      });
      h += '</div>';
    });
    /* 故事排序 */
    if (m.storyEvents && m.storyEvents.length) {
    h += '<div class="card sec"><div class="sec-title">🧩 故事排一排（复述故事第一步）</div><div class="hint">按发生顺序点击下面的句子。</div><div class="order-area" id="storyOrder"></div><div class="order-done" id="storyDone"></div><div class="q-actions"><button class="btn btn-ghost btn-sm" id="storyReset">↺ 重新开始</button></div></div>';
    }
    /* 写一写 */
    if (m.writeTasks && m.writeTasks.length) {
    h += '<div class="card sec"><div class="sec-title">✏️ 写一写：用 and / but / because 连句</div>';
    m.writeTasks.forEach(function (t, i) {
      h += '<div class="write-item"><div class="line-en"><span>' + esc(t.prompt) + '</span></div>';
      h += '<button class="btn btn-ghost btn-sm reveal-btn" data-reveal="wt' + i + '">👁 看参考</button>';
      h += '<div class="line-zh hidden" id="wt' + i + '">' + esc(t.ref) + '<br>' + speakBtn(t.ref) + ' ' + esc(t.exp) + '</div></div>';
    });
    h += '</div>';
    }
    /* 口语任务 */
    if (m.speakTask && m.speakTask.frames && m.speakTask.frames.length) {
    h += '<div class="card sec"><div class="sec-title">🎤 口语挑战：' + esc(m.speakTask.title) + '</div>';
    h += '<div class="hint">' + esc(m.speakTask.tip) + '</div>';
    m.speakTask.frames.forEach(function (f) {
      h += '<div class="line-en">' + speakBtn(f) + '<span>' + esc(f) + '</span></div>';
    });
    h += '</div>';
    }
  } else {
    m.paragraphs.forEach(function (p, pi) {
      const sents = splitSentences(p);
      h += '<div class="card sec"><div class="sec-title">📄 第 ' + (pi + 1) + ' 段 <button class="btn-sound" data-para="' + pi + '">🔊 连读</button></div>';
      sents.forEach(function (s) {
        h += '<div class="line"><div class="line-en">' + speakBtn(s) + '<span>' + esc(s) + '</span></div></div>';
      });
      h += '</div>';
    });
    if (m.unknowns.length) {
      h += '<div class="card sec"><div class="sec-title">🆕 未收录生词（' + m.unknowns.length + '）</div><div class="hint">填上中文意思后，这些词也会进入词汇练习；点击「保存含义」。</div>';
      m.unknowns.slice(0, 40).forEach(function (u) {
        const zh = m.meanings[u.en] || "";
        h += '<div class="unk-row"><span class="unk-en">' + esc(u.en) + '</span><span class="unk-count">×' + u.count + '</span>';
        h += '<input class="unk-input" data-unk="' + esc(u.en) + '" placeholder="中文意思（选填）" value="' + esc(zh) + '"></div>';
      });
      h += '<div class="q-actions"><button class="btn btn-primary btn-sm" id="saveMeanings">💾 保存含义</button></div></div>';
    }
  }
  view.innerHTML = h;
  bindSpeakBtns(view);
  lazyCrops(view);

  $all("[data-para]").forEach(function (b) {
    b.onclick = function () { playParagraph(b.getAttribute("data-para")); };
  });
  $all(".reveal-btn").forEach(function (b) {
    b.onclick = function () { $("#" + b.getAttribute("data-reveal")).classList.toggle("hidden"); };
  });
  const zt = $("#zhToggle");
  if (zt) zt.onchange = function () { S.showZh = zt.checked; renderLessonTab(); };
  $("#stopAll").onclick = stopSpeak;

  const ra = $("#readAll");
  if (ra) ra.onclick = function () {
    const all = [];
    m.unitText.forEach(function (sec) {
      sec.lines.forEach(function (l) {
        /* 连读时同样去掉"说话人："，否则会把名字一起念出来 */
        const t = ttsTextOf(l.en);
        if (t && /[A-Za-z]/.test(t)) all.push(t);
      });
    });
    speak(all.join(" "));
  };
  const tq = $("#tfQuiz");
  if (tq) tq.onclick = function () { startQuiz("课文判断 ✓✗", genStoryTF(m, 4), { regen: function () { startQuiz("课文判断 ✓✗", genStoryTF(m, 4), {}); } }); };

  if (m.storyEvents && m.storyEvents.length && $("#storyOrder")) initStoryOrder(m);
  const sm = $("#saveMeanings");
  if (sm) sm.onclick = function () {
    $all(".unk-input").forEach(function (inp) {
      const k = inp.getAttribute("data-unk");
      if (inp.value.trim()) m.meanings[k] = inp.value.trim();
    });
    saveJSON(K_CUSTOM + ".meanings." + m.id, m.meanings);
    S.custom = buildCustomFromModel(m);
    toast("已保存，生词含义已加入词汇练习 ✔");
    renderLessonTab();
  };
}
function buildCustomFromModel(m) {
  const model = buildCustom(m.rawText, m.title);
  model.id = m.id;
  model.meanings = m.meanings;
  model.words = model.words.concat(Object.keys(m.meanings).map(function (k) {
    return { en: k, pos: "", zh: m.meanings[k], core: false, fromDict: false };
  }));
  return model;
}
function initStoryOrder(m) {
  const area = $("#storyOrder");
  const doneBox = $("#storyDone");
  let order = [];
  const shuffled = shuffle(m.storyEvents.map(function (_, i) { return i; }));
  function paint() {
    area.innerHTML = "";
    shuffled.forEach(function (idx) {
      if (order.indexOf(idx) >= 0) return;
      const b = document.createElement("button");
      b.className = "chip"; b.textContent = m.storyEvents[idx].t;
      b.onclick = function () { order.push(idx); paint(); checkStory(); };
      area.appendChild(b);
    });
    doneBox.textContent = "";
  }
  function checkStory() {
    if (order.length !== m.storyEvents.length) return;
    const ok = order.every(function (v, i) { return v === i; });
    doneBox.textContent = ok ? "🎉 顺序正确！现在试着用自己的话复述一遍吧！" : "再想想哦：开头是图图在和别人玩……（点击“重新开始”再试）";
    doneBox.style.color = ok ? "#178a50" : "#c0483c";
    if (!ok) { order = []; setTimeout(paint, 1200); }
  }
  $("#storyReset").onclick = function () { order = []; paint(); };
  paint();
}

/* ---- 词汇 ---- */
function renderWordsTab() {
  const m = currentModel();
  const view = $("#view");
  const usable = m.words.filter(function (w) { return w.zh; });
  let h = '<div class="tab-head card"><div class="tab-title">🔤 词汇学习 <span class="badge">' + usable.length + ' 词</span></div>';
  h += '<div class="hint">点击 🔊 听发音。带 ★ 的是学习档案里的核心词。' +
       '　<button class="btn btn-ghost btn-sm" id="btnAudioTest">🔊 音频自检</button>' +
       '<div class="q-sub" id="audioTestOut" style="margin-top:6px"></div></div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" data-q="e2c">英 → 汉（10题）</button>';
  h += '<button class="btn btn-primary" data-q="c2e">汉 → 英（10题）</button>';
  h += '<button class="btn btn-primary" data-q="listen">听音选词（10题）</button>';
  h += '<button class="btn btn-primary" data-q="listenZh">听音选义（10题）</button>';
  h += '</div></div><div class="cards-grid">';
  usable.forEach(function (w, i) {
    const inSrs = !!SRS.items[w.en];
    h += '<div class="card word-card">';
    const _ipa = ipaOf(w.en);
    h += '<div class="w-top"><span class="w-en">' + (w.core ? '★ ' : '') + esc(w.en) + '</span>' +
         (_ipa ? '<span class="w-ipa">' + esc(_ipa) + '</span>' : '') + speakBtn(w.en, true) + '</div>';
    h += '<div class="w-pos">' + esc(w.pos || "") + (w.audio ? ' <span class="badge human">真人</span>' : '') + '</div>';
    h += '<div class="w-zh">' + esc(w.zh) + (w.audio && w.audio.zh ? ' ' + playFileBtn(w.audio.zh, "🔈") : '') + '</div>';
    if (w.ex) h += '<div class="w-ex">' + speakBtn(w.ex) + '<span>' + esc(w.ex) + (w.exZh ? '<br><i>' + esc(w.exZh) + '</i>' : '') + '</span></div>';
    if (w.audio && w.audio.ex) h += '<div class="w-tbaudio">' + playFileBtn(w.audio.ex, "📻") + '<span>词条原声（真人朗读+例句）</span></div>';
    h += '<div class="w-foot"><button class="btn btn-ghost btn-sm srs-add" data-srs="' + esc(w.en) + '" data-zh="' + esc(w.zh) + '">' + (inSrs ? "✓ 已在生词本" : "＋ 生词本") + '</button></div>';
    h += '</div>';
  });
  h += '</div>';
  view.innerHTML = h;
  bindSpeakBtns(view);
  /* 预取本页词音频到内存，点击即响（隧道慢时尤其重要） */
  try { TTS.prefetch(usable.map(function (w) { return w.audio && w.audio.word; }).filter(Boolean), 4 * 1024 * 1024); } catch (e) {}
  const atBtn = $("#btnAudioTest"), atOut = $("#audioTestOut");
  if (atBtn) atBtn.onclick = function () {
    const m = currentModel();
    const w = ((m && m.words) || []).filter(function (x) { return x.audio && x.audio.word; })[0];
    const f = w ? w.audio.word : ((m && m.words && m.words[0]) ? null : null);
    const lines = [];
    lines.push("① speechSynthesis: " + (window.speechSynthesis ? ("voices=" + (speechSynthesis.getVoices() || []).length) : "不可用"));
    lines.push("② 测试音频: " + (f || "（本单元无真人音频）"));
    lines.push("④ 累计失败: " + TTS._fails + " 次" + (TTS._lastErr ? ("（最近：" + TTS._lastErr + "）") : ""));
    if (atOut) atOut.textContent = lines.join("　");
    const done = function (extra) { if (atOut) atOut.textContent = lines.concat(extra).join("　"); };
    if (!f) {
      try { speak((w && w.en) || "hello"); done(["③ 已调用合成音（若无声=浏览器无语音）"]); } catch (e) { done(["③ 合成音异常: " + e.name]); }
      return;
    }
    let settled = false;
    const a = TTS._mkAudio(f);
    a.addEventListener("playing", function () { if (settled) return; settled = true; done(["③ 播放成功 ▶"]); });
    a.addEventListener("error", function () {
      if (settled) return; settled = true;
      const e = a.error || {};
      done(["③ 播放失败 code=" + (e.code != null ? e.code : "?") + " " + (e.message || "")]);
    });
    TTS._startPlay(a, S.rate, function () {
      if (settled) return; settled = true;
      done(["③ 被浏览器拦截（play 被拒），readyState=" + a.readyState + "　④ 累计失败 " + TTS._fails + " 次，最近: " + (TTS._lastErr || "无")]);
    });
    setTimeout(function () { if (!settled) { settled = true; done(["③ 超时无响应（8s），readyState=" + a.readyState + " networkState=" + a.networkState + "　④ 累计失败 " + TTS._fails + " 次，最近: " + (TTS._lastErr || "无")]); } }, 8000);
  };
  $all(".srs-add").forEach(function (b) {
    b.onclick = function () {
      const en = b.getAttribute("data-srs");
      if (SRS.items[en]) { toast("已在生词本中"); return; }
      srsAdd(en, b.getAttribute("data-zh"), "", "词汇卡");
      toast("已加入生词本 ✔");
      renderWordsTab();
    };
  });
  $all("[data-q]").forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-q");
      const cfg = {
        e2c: ["词汇 · 英译汉", function () { return genWordE2C(m, 10); }],
        c2e: ["词汇 · 汉译英", function () { return genWordC2E(m, 10); }],
        listen: ["词汇 · 听音选词", function () { return genListenWord(m, 10); }],
        listenZh: ["词汇 · 听音选义", function () { return genListenWordZh(m, 10); }]
      }[t];
      const regen = function () { startQuiz(cfg[0], cfg[1](), { regen: regen }); };
      startQuiz(cfg[0], cfg[1](), { regen: regen });
    };
  });
}

/* ---- 短语 ---- */
function renderPhrasesTab() {
  const m = currentModel();
  const view = $("#view");
  let h = '<div class="tab-head card"><div class="tab-title">🔗 短语学习 <span class="badge">' + m.phrases.length + ' 条</span></div>';
  h += '<div class="hint">徽章 🤝 是本单元的“相处之道”短语。</div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" data-q="e2c">英 → 汉（8题）</button>';
  h += '<button class="btn btn-primary" data-q="c2e">汉 → 英（8题）</button>';
  h += '<button class="btn btn-primary" data-q="listen">听音选短语（8题）</button>';
  h += '</div></div><div class="cards-grid">';
  m.phrases.forEach(function (p) {
    const inSrs = !!SRS.items[p.en];
    h += '<div class="card word-card">';
    h += '<div class="w-top"><span class="w-en">' + (p.social ? '<span class="badge social">🤝 相处之道</span> ' : '') + esc(p.en) + '</span>' + speakBtn(p.en, true) + '</div>';
    h += '<div class="w-zh">' + esc(p.zh) + '</div>';
    if (p.ex) h += '<div class="w-ex">' + speakBtn(p.ex) + '<span>' + esc(p.ex) + (p.exZh ? '<br><i>' + esc(p.exZh) + '</i>' : '') + '</span></div>';
    h += '<div class="w-foot"><button class="btn btn-ghost btn-sm srs-add" data-srs="' + esc(p.en) + '" data-zh="' + esc(p.zh) + '">' + (inSrs ? "✓ 已在生词本" : "＋ 生词本") + '</button></div>';
    h += '</div>';
  });
  h += '</div>';
  view.innerHTML = h;
  bindSpeakBtns(view);
  $all(".srs-add").forEach(function (b) {
    b.onclick = function () {
      const en = b.getAttribute("data-srs");
      if (SRS.items[en]) { toast("已在生词本中"); return; }
      srsAdd(en, b.getAttribute("data-zh"), "", "短语卡");
      toast("已加入生词本 ✔");
      renderPhrasesTab();
    };
  });
  $all("[data-q]").forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-q");
      const cfg = {
        e2c: ["短语 · 英译汉", function () { return genPhraseE2C(m, 8); }],
        c2e: ["短语 · 汉译英", function () { return genPhraseC2E(m, 8); }],
        listen: ["短语 · 听音选短语", function () { return genListenPhrase(m, 8); }]
      }[t];
      const regen = function () { startQuiz(cfg[0], cfg[1](), { regen: regen }); };
      startQuiz(cfg[0], cfg[1](), { regen: regen });
    };
  });
}

/* ---- 句式 ---- */
function renderPatternsTab() {
  const m = currentModel();
  const view = $("#view");
  let h = '<div class="tab-head card"><div class="tab-title">✨ 重要句式</div><div class="hint">例句都可以点 🔊 跟读。</div></div>';
  m.patterns.forEach(function (p) {
    h += '<div class="card sec"><div class="sec-title">✨ ' + esc(p.name) + '</div>';
    h += '<div class="pattern-zh">' + esc(p.zh || "") + '</div>';
    if (p.note) h += '<div class="hint">' + esc(p.note) + '</div>';
    p.examples.forEach(function (e) {
      h += '<div class="line"><div class="line-en">' + speakBtn(e.en) + '<span>' + esc(e.en) + '</span></div>';
      if (e.zh) h += '<div class="line-zh">' + esc(e.zh) + '</div>';
      h += '</div>';
    });
    h += '</div>';
  });
  if (!m.patterns.length) h += '<div class="card">这篇课文中未自动识别到典型句式。</div>';
  view.innerHTML = h;
  bindSpeakBtns(view);
}

/* ---- 语法 ---- */
function renderGrammarTab() {
  const m = currentModel();
  const view = $("#view");
  const isU4 = (m.id === "unit4" && typeof UNIT4_KEY !== "undefined");
  let h = '<div class="tab-head card"><div class="tab-title">📐 语法讲解</div>';
  if (isU4) h += '<div class="hint">先看下面的「本单元重点」，再用专项练习巩固——重点多练几遍更牢。</div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" data-q="grammar">语法选择填空（10题）</button>';
  h += '<button class="btn btn-primary" data-q="cloze">选词填空（8题）</button>';
  h += '<button class="btn btn-primary" data-q="reorder">连词成句（8题）</button>';
  if (isU4) {
    h += '<button class="btn" data-q="phonicsU4">🔤 语音辨析 ai/ay（8题）</button>';
    h += '<button class="btn" data-q="begoingU4">🧩 be going to 句式（8题）</button>';
    h += '<button class="btn" data-q="clozeU4">📝 课文完形（5题）</button>';
    h += '<button class="btn" data-q="orderU4">🔢 日记事件排序（5题）</button>';
    h += '<button class="btn" data-q="quoteU4">💬 名言理解（5题）</button>';
  }
  h += '</div></div>';
  if (isU4) h += renderUnit4KeyCards();
  (m.grammarPoints || []).forEach(function (g) {
    h += '<div class="card sec"><div class="sec-title">' + (g.core ? '<span class="badge core">核心</span> ' : '') + esc(g.title) + '</div>';
    h += '<div class="grammar-body">' + g.body + '</div><ul class="rules">';
    g.rules.forEach(function (r) { h += '<li>' + r + '</li>'; });
    h += '</ul><div class="tip">💡 ' + esc(g.tip) + '</div></div>';
  });
  if (!(m.grammarPoints || []).length) h += '<div class="card">' + (m.kind === "builtin" ? '本单元暂无固定语法讲解，可直接做下面的语法选择填空。' : '自定义课文暂无固定语法讲解，可直接做“语法选择填空”（自动生成）。') + '</div>';
  view.innerHTML = h;
  $all("[data-q]").forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-q");
      const cfg = {
        grammar: ["语法 · 选择填空", function () { return genGrammar(m, 10); }],
        cloze: ["语法 · 选词填空", function () { return genCloze(m, 8); }],
        reorder: ["语法 · 连词成句", function () { return genReorder(m, 8); }],
        phonicsU4: ["专项 · 语音 ai/ay", function () { return genPhonicsKeyU4(8); }],
        begoingU4: ["专项 · be going to 句式", function () { return genBeGoingToU4(8); }],
        clozeU4: ["专项 · 课文完形", function () { return genClozeU4(); }],
        orderU4: ["专项 · 日记事件排序", function () { return genStoryOrderU4(); }],
        quoteU4: ["专项 · 名言理解", function () { return genQuoteU4(); }]
      }[t];
      if (!cfg) return;
      const regen = function () { startQuiz(cfg[0], cfg[1](), { regen: regen }); };
      startQuiz(cfg[0], cfg[1](), { regen: regen });
    };
  });
}

/* Unit 4「本单元重点」速览卡片：语音（语法详解在下方的 grammarPoints 卡片里） */
function renderUnit4KeyCards() {
  const K = UNIT4_KEY;
  let h = '';
  h += '<div class="card sec"><div class="sec-title"><span class="badge core">重点</span> 🔊 语音：' + esc(K.phonics.title) + '</div>';
  h += '<ul class="rules"><li>' + esc(K.phonics.point) + '</li></ul>';
  h += '<div class="grammar-body"><b>ai</b> → ' + esc(K.phonics.ai.join('、')) + '<br><b>ay</b> → ' + esc(K.phonics.ay.join('、')) + '</div></div>';
  return h;
}

/* ---- 听力 ---- */
function renderListenTab() {
  const m = currentModel();
  const view = $("#view");
  let h = '<div class="tab-head card"><div class="tab-title">🎧 听力训练</div>';
  h += '<div class="hint">电脑/手机会朗读英语。若没有声音，请检查系统音量，或换用 Chrome / Edge 浏览器。</div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" data-q="w">听单词 → 选词汇（10题）</button>';
  h += '<button class="btn btn-primary" data-q="wz">听单词 → 选汉语（10题）</button>';
  h += '<button class="btn btn-primary" data-q="s">听句子 → 选句子（8题）</button>';
  h += '<button class="btn btn-primary" data-q="p">听短文 → 选答案（6题）</button>';
  h += '</div></div>';
  /* 课本原声列表只列"整段课文音频"；单词音频（shop_朗读.mp3）不该在这里出现，
     它们已经在词汇卡上按词挂好了。 */
  let tracks = (m.tracks && m.tracks.length) ? m.tracks : (m.kind === "builtin" ? TEXTBOOK_TRACKS : []);
  tracks = tracks.filter(function (t) { return !t.isWordFile; });
  if (tracks.length) {
    h += '<div class="card sec"><div class="sec-title">📻 课本原声（教材配套音频）</div>';
    h += '<div class="hint">点了就整段播放。想听某一句，去「📖 课文」页点那句话旁边的 🔊，会直接从这一句开始放。</div>';
    tracks.forEach(function (t) {
      h += '<div class="tb-row">' + playFileBtn(t.file, "▶") +
           '<div><div class="tb-title">' + esc(t.title) + '</div>' +
           '<div class="tb-zh">' + esc(t.zh) + (t.dur ? ' · ' + esc(t.dur) : '') + '</div></div>' +
           (t.isSegment ? '<button class="btn btn-ghost btn-sm" data-open-sec="' + esc(String(t.title)) + '">去课文</button>' : '') +
           '</div>';
    });
    h += '</div>';
  }
  if (m.kind === "builtin" && m.id === "unit3") {
    h += '<div class="card sec"><div class="sec-title">🎧 听力小剧场：Sally &amp; Mia</div>';
    h += '<div class="hint">课本听力场景（第 4 段原声）没有逐句原文，可先播放原声再做题。</div>';
    h += '<button class="btn btn-primary" id="playSally">📻 播放课本原声（第4段）</button>';
    h += '<div class="line" style="margin-top:8px"><div class="line-en">' + speakBtn(SALLY_TEXT) + '<span>Why are Sally and Mia angry with each other? … （合成语音版全文）</span></div></div>';
    h += '<div class="q-actions"><button class="btn btn-ghost" id="sallyQ">做一做场景选择题</button></div></div>';
  }
  view.innerHTML = h;
  bindSpeakBtns(view);
  $all("[data-q]").forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-q");
      const cfg = {
        w: ["听力 · 听音选词", function () { return genListenWord(m, 10); }],
        wz: ["听力 · 听音选义", function () { return genListenWordZh(m, 10); }],
        s: ["听力 · 听句选句", function () { return genListenSent(m, 8); }],
        p: ["听力 · 听短文答题", function () { return genPassage(m, 6); }]
      }[t];
      const regen = function () { startQuiz(cfg[0], cfg[1](), { regen: regen }); };
      startQuiz(cfg[0], cfg[1](), { regen: regen });
    };
  });
  const ps = $("#playSally");
  if (ps) ps.onclick = function () { TTS.playFile(TEXTBOOK_TRACKS[3].file, { fallback: function () { speak(SALLY_TEXT); } }); };
  const sq = $("#sallyQ");
  if (sq) sq.onclick = function () {
    const qs = [
      mkQ({ kind: "listen-sent", prompt: "Why are Sally and Mia angry with each other?", sub: "🎧 可先点上方“播放课本原声（第4段）”再作答", audio: "", audioFile: TEXTBOOK_TRACKS[3].file, options: ["Because they want to do different things on Saturday.", "Because they don't want to share things.", "Because they have different plans for their science homework."], answer: 2, explain: "她们的科学作业计划不同，所以生气了。（课本原声第4段）" }),
      mkQ({ kind: "grammar", prompt: "First, ___ sorry to Mia.", sub: "补全建议", options: ["say", "says", "saying"], answer: 0, explain: "祈使句用动词原形 say。" })
    ];
    startQuiz("听力小剧场 · Sally & Mia", qs, {});
  };
}

/* ---- 生词本 ---- */
function srsHtml() {
  const m = currentModel();
  const due = srsDueList();
  const items = Object.keys(SRS.items);
  const mastered = items.filter(function (k) { return SRS.items[k].state === "已掌握"; }).length;
  let h = '<div class="tab-head card"><div class="tab-title">🗂 生词本 · 间隔复习</div>';
  h += '<div class="hint">复习节奏：答对进下一档（+1 / +3 / +7 / +16 / +35 天），答错回退上一档并当天重现。复习时先考后揭。</div>';
  h += '<div class="srs-stats"><span class="stat">共 ' + items.length + ' 条</span><span class="stat hot">今日待复习 ' + due.length + ' 条</span><span class="stat ok">已掌握 ' + mastered + ' 条</span></div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" id="srsReview" ' + (due.length ? "" : "disabled") + '>▶ 开始今日复习（' + due.length + '）</button>';
  h += '<button class="btn btn-primary" id="srsDay1">⚡ Day 1 核心词自测（15题）</button>';
  h += '</div>';
  h += '<div class="srs-add-row"><input id="srsNewEn" placeholder="单词/短语（英文）"><input id="srsNewZh" placeholder="中文意思"><button class="btn btn-ghost btn-sm" id="srsAddBtn">＋ 添加</button></div>';
  h += '</div>';
  h += '<div class="card"><div class="table-wrap"><table class="srs-table"><thead><tr><th>单词 / 短语</th><th>释义</th><th>间隔档</th><th>下次复习</th><th>状态</th><th></th></tr></thead><tbody>';
  items.slice().sort(function (a, b) {
    const A = SRS.items[a], B = SRS.items[b];
    if ((A.due || "9999") !== (B.due || "9999")) return (A.due || "9999") < (B.due || "9999") ? -1 : 1;
    return a.localeCompare(b);
  }).forEach(function (k) {
    const it = SRS.items[k];
    const lv = it.state === "已掌握" ? "毕业 🎓" : "+" + SRS_INTERVALS[it.level] + "天";
    h += '<tr><td class="srs-en">' + speakBtn(k) + esc(k) + '</td><td>' + esc(it.zh) + '</td><td>' + lv + '</td><td>' + (it.due || "—") + '</td>';
    h += '<td><span class="' + (it.state === "已掌握" ? "ok" : "hot") + '">' + it.state + '</span></td>';
    h += '<td><button class="btn btn-ghost btn-sm srs-reset" data-k="' + esc(k) + '">↺</button> <button class="btn btn-ghost btn-sm srs-del" data-k="' + esc(k) + '">🗑</button></td></tr>';
  });
  h += '</tbody></table></div></div>';
  return h;
}
function srsBind(root) {
  const due = srsDueList();
  bindSpeakBtns(root || $("#view"));
  $("#srsReview").onclick = function () {
    if (!due.length) return;
    const qs = genSrsReview(due, Math.min(due.length, 12));
    startQuiz("生词本 · 今日复习", qs, { requeue: true });
  };
  $("#srsDay1").onclick = function () {
    const level0 = Object.keys(SRS.items).filter(function (k) { return SRS.items[k].level === 0; });
    const keys = sample(level0.length ? level0 : Object.keys(SRS.items), 15);
    startQuiz("Day 1 · 核心词自测（先考后揭）", genSrsReview(keys, keys.length), { requeue: true });
  };
  $("#srsAddBtn").onclick = function () {
    const en = $("#srsNewEn").value.trim();
    const zh = $("#srsNewZh").value.trim();
    if (!en) { toast("请输入英文"); return; }
    if (srsAdd(en, zh, "", "自录")) { toast("已添加 ✔"); renderStudyBoxTab(); }
    else toast("这个词已在生词本里啦");
  };
  $all(".srs-del").forEach(function (b) {
    b.onclick = function () { srsRemove(b.getAttribute("data-k")); renderStudyBoxTab(); };
  });
  $all(".srs-reset").forEach(function (b) {
    b.onclick = function () { srsReset(b.getAttribute("data-k")); renderStudyBoxTab(); };
  });
}

/* ---- 综合测验 ---- */
function renderTestTab() {
  const m = currentModel();
  const view = $("#view");
  const isU4 = (m.id === "unit4" && typeof UNIT4_KEY !== "undefined");
  let h = '<div class="tab-head card"><div class="tab-title">📝 综合测验</div>';
  h += '<div class="hint">词汇 + 短语 + 语法 + 选词填空 + 连词成句 + 听力' + (m.kind === "builtin" ? " + 课文判断" : "") + (isU4 ? " + 本单元重点专项" : "") + '，检验本课所学。</div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" data-n="10">快测 10 题</button>';
  h += '<button class="btn btn-primary" data-n="15">标准 15 题</button>';
  h += '<button class="btn btn-primary" data-n="20">挑战 20 题</button>';
  h += '</div></div>';
  /* 分组闯关 · 本组测试（每组 8~10 词，和游戏用同一套进度） */
  const lvT = lvlBuild("word");
  h += '<div class="card sec"><div class="sec-title">🎯 分组闯关 · 第 ' + Math.min(lvT.idx, lvT.groups) + ' / ' + lvT.groups + ' 组 · 本组 ' + lvT.list.length + ' 词</div>';
  h += '<div class="btn-row"><button class="btn btn-primary" data-group="1">本组快测（10 题）</button></div>';
  h += '<div class="hint">上面三个按钮考全单元；「本组快测」只考当前这组（约 8~10 个词），和游戏的闯关进度共用。</div></div>';
  if (isU4) {
    /* 本单元重点专项：直接取自教材解读，练重点、反复练 */
    h += '<div class="card sec"><div class="sec-title">🎯 本单元重点专项（练透再测）</div><div class="btn-row">';
    h += '<button class="btn" data-u4="phonicsU4">🔤 语音 ai/ay（8题）</button>';
    h += '<button class="btn" data-u4="begoingU4">🧩 be going to（8题）</button>';
    h += '<button class="btn" data-u4="clozeU4">📝 课文完形（5题）</button>';
    h += '<button class="btn" data-u4="orderU4">🔢 事件排序（5题）</button>';
    h += '<button class="btn" data-u4="quoteU4">💬 名言理解（5题）</button>';
    h += '</div></div>';
    h += '<div class="card sec"><div class="sec-title">✅ 本单元 can-do 自查</div><ul class="rules">';
    UNIT4_KEY.canDo.forEach(function (t) { h += '<li>□ ' + esc(t) + '</li>'; });
    h += '</ul></div>';
  } else if (m.id === "unit5" && typeof UNIT5_KEY !== "undefined" && UNIT5_KEY.canDo) {
    h += '<div class="card sec"><div class="sec-title">✅ 本单元 can-do 自查</div><ul class="rules">';
    UNIT5_KEY.canDo.forEach(function (t) { h += '<li>□ ' + esc(t) + '</li>'; });
    h += '</ul></div>';
    if (UNIT5_KEY.phonics) {
      const ph = UNIT5_KEY.phonics;
      h += '<div class="card sec"><div class="sec-title">🔤 本单元语音 · ' + esc(ph.title) + '</div>';
      h += '<p class="hint">' + esc(ph.point) + '</p><ul class="rules">' +
        '<li><b>igh</b>：' + esc(ph.igh.join('、')) + '</li>' +
        '<li><b>y</b>：' + esc(ph.y.join('、')) + '</li>' +
        '<li><b>ie</b>：' + esc(ph.ie.join('、')) + '</li></ul></div>';
    }
  } else if (m.id === "unit6" && typeof UNIT6_KEY !== "undefined" && UNIT6_KEY.canDo) {
    h += '<div class="card sec"><div class="sec-title">✅ 本单元 can-do 自查</div><ul class="rules">';
    UNIT6_KEY.canDo.forEach(function (t) { h += '<li>□ ' + esc(t) + '</li>'; });
    h += '</ul></div>';
    if (UNIT6_KEY.phonics) {
      const ph = UNIT6_KEY.phonics;
      h += '<div class="card sec"><div class="sec-title">🔤 本单元语音 · ' + esc(ph.title) + '</div>';
      h += '<p class="hint">' + esc(ph.point) + '</p><ul class="rules">';
      Object.keys(ph).forEach(function (kk) {
        if (kk === "title" || kk === "point" || !Array.isArray(ph[kk])) return;
        h += '<li><b>' + esc(kk) + '</b>：' + esc(ph[kk].join('、')) + '</li>';
      });
      h += '</ul></div>';
    }
  } else if (m.kind === "builtin" && m.id === "unit3") {
    h += '<div class="card sec"><div class="sec-title">🎯 本课 can-do 自查</div><ul class="rules">';
    h += '<li>□ 能说出 8 个“相处之道”短语（去短语页打卡）</li>';
    h += '<li>□ 能用 and / but / because 写 5 句以上连贯句子（去语法页“写一写”）</li>';
    h += '<li>□ 能 1 分钟口头介绍自己最好的朋友（去课文页“口语挑战”）</li>';
    h += '<li>□ 能复述 Duoduo\u2019s best friends 故事（去课文页“故事排一排”）</li>';
    h += '</ul></div>';
  }
  view.innerHTML = h;
  $all("[data-n]").forEach(function (b) {
    b.onclick = function () {
      const n = +b.getAttribute("data-n");
      const regen = function () { startQuiz("综合测验", genMixed(m, n), { regen: regen }); };
      startQuiz("综合测验", genMixed(m, n), { regen: regen });
    };
  });
  $all("[data-group]").forEach(function (b) {
    b.onclick = function () {
      const make = function () { return lvlGroupModel("word"); };
      const start = function () { const g = make(); startQuiz("本组测试", genMixed(g.model, 10), { regen: start }); };
      start();
    };
  });
  $all("[data-u4]").forEach(function (b) {
    b.onclick = function () {
      const t = b.getAttribute("data-u4");
      const cfg = {
        phonicsU4: ["专项 · 语音 ai/ay", function () { return genPhonicsKeyU4(8); }],
        begoingU4: ["专项 · be going to 句式", function () { return genBeGoingToU4(8); }],
        clozeU4: ["专项 · 课文完形", function () { return genClozeU4(); }],
        orderU4: ["专项 · 事件排序", function () { return genStoryOrderU4(); }],
        quoteU4: ["专项 · 名言理解", function () { return genQuoteU4(); }]
      }[t];
      if (!cfg) return;
      const regen = function () { startQuiz(cfg[0], cfg[1](), { regen: regen }); };
      startQuiz(cfg[0], cfg[1](), { regen: regen });
    };
  });
}

/* ---- 错题本 ---- */
function wrongHtml() {
  let h = '<div class="tab-head card"><div class="tab-title">⭐ 错题本 <span class="badge">' + WRONG.length + ' 题</span></div>';
  h += '<div class="hint">做错的题会自动收进来。词汇/短语答错时，对应生词也会自动进生词本并回退复习档。</div>';
  h += '<div class="btn-row">';
  h += '<button class="btn btn-primary" id="wrPractice" ' + (WRONG.length ? "" : "disabled") + '>▶ 练错题（' + WRONG.length + '）</button>';
  h += '<button class="btn btn-ghost" id="wrClear" ' + (WRONG.length ? "" : "disabled") + '>🗑 清空</button>';
  h += '</div></div>';
  if (WRONG.length) {
    h += '<div class="card">';
    WRONG.slice().reverse().forEach(function (q) {
      h += '<div class="wrong-item"><div class="wi-q">' + esc(q.prompt) + '</div><div class="wi-a">正确答案：' + esc(q.kind === "reorder" ? q.sentence : q.options[q.answer]) + '</div>';
      if (q.explain) h += '<div class="wi-e">' + esc(q.explain) + '</div>';
      h += '<div class="wi-t">' + esc(q.title || "") + (q.time ? " · " + esc(q.time) : "") + '</div></div>';
    });
    h += '</div>';
  }
  return h;
}
function wrongBind() {
  $("#wrPractice").onclick = function () {
    const qs = shuffle(WRONG).map(function (q) {
      const c = {}; for (var k in q) c[k] = q[k]; c.srsKey = null; return shuffleOptions(c);
    });
    startQuiz("错题本 · 重练", qs, {});
  };
  $("#wrClear").onclick = function () {
    if (confirm("确定清空错题本吗？")) { clearWrong(); renderStudyBoxTab(); }
  };
}

/* ---- 生词本 + 错题本合并模块（两块功能，同一标签页） ---- */
function renderStudyBoxTab() {
  const view = $("#view");
  const due = srsDueList();
  const items = Object.keys(SRS.items);
  const mastered = items.filter(function (k) { return SRS.items[k].state === "已掌握"; }).length;
  let h = '<div class="tab-head card"><div class="tab-title">📒 生词 · 错题本</div>';
  h += '<div class="hint">上半部分：<b>🗂 生词本</b>（间隔复习 +1/+3/+7/+16/+35 天）；下半部分：<b>⭐ 错题本</b>（做错的题自动收录）。</div>';
  h += '<div class="srs-stats"><span class="stat">生词 ' + items.length + ' 条</span><span class="stat hot">今日待复习 ' + due.length + ' 条</span>' +
       '<span class="stat ok">已掌握 ' + mastered + ' 条</span><span class="stat hot">错题 ' + WRONG.length + ' 题</span></div>';
  h += '</div>';
  h += srsHtml();
  h += '<div class="sb-divider">⭐ 错题本</div>';
  h += wrongHtml();
  view.innerHTML = h;
  srsBind(view);
  wrongBind();
}

/* ================= 上传课文 ================= */
function readFileAsText(file, cb) {
  const reader = new FileReader();
  reader.onload = function () {
    const buf = reader.result;
    let text = "";
    try { text = new TextDecoder("utf-8", { fatal: false }).decode(buf); } catch (e) { text = reader.result; }
    if (text.indexOf("\uFFFD") >= 0 && typeof TextDecoder !== "undefined") {
      try { text = new TextDecoder("gbk").decode(buf); } catch (e) {}
    }
    cb(text);
  };
  reader.readAsArrayBuffer(file);
}

/* PDF 课文：优先读取文字层；扫描版（无文字层）给出 OCR 转换指引 */
function handlePdfFile(file) {
  /* pdf.js 体积大且仅上传 PDF 时用到，改为按需加载，避免拖慢 iPad 首屏 */
  if (typeof pdfjsLib === "undefined") {
    toast("正在加载 PDF 解析组件…");
    const sc = document.createElement("script");
    sc.src = "pdfjs/pdf.min.js?v=20261024";
    sc.onload = function () { setTimeout(function () { handlePdfFile(file); }, 0); };
    sc.onerror = function () {
      showScanModal("未找到 PDF 解析组件（pdfjs/pdf.min.js），请确认应用文件夹完整，或用 OCR 工具转换后上传 txt。");
    };
    document.head.appendChild(sc);
    return;
  }
  toast("正在读取 PDF（" + file.name + "）…");
  const reader = new FileReader();
  reader.onload = function () {
    try { pdfjsLib.GlobalWorkerOptions.workerSrc = "pdfjs/pdf.worker.min.js"; } catch (e) {}
    pdfjsLib.getDocument({ data: reader.result }).promise.then(function (pdf) {
      const pages = [];
      let p = 1;
      function readPage() {
        if (p > pdf.numPages) { finish(); return; }
        pdf.getPage(p).then(function (page) { return page.getTextContent(); }).then(function (tc) {
          let line = "";
          const paras = [];
          (tc.items || []).forEach(function (it) {
            if (!it.str) return;
            line += it.str;
            if (it.hasEOL) { paras.push(line.trim()); line = ""; }
          });
          if (line.trim()) paras.push(line.trim());
          /* 合并被换行打断的段落/句子 */
          const merged = [];
          paras.forEach(function (ln) {
            if (!ln) return;
            const prev = merged[merged.length - 1];
            if (prev && !/[.!?:;"”)]$/.test(prev) && !/^[•·\-–—\d]/.test(ln) && prev.length >= 40 && prev.length < 400) {
              merged[merged.length - 1] = prev.replace(/-$/, "") + " " + ln;
            } else merged.push(ln);
          });
          pages.push(merged.join("\n"));
          p++;
          readPage();
        }).catch(function () { pages.push(""); p++; readPage(); });
      }
      function finish() {
        const text = pages.join("\n\n").replace(/[ \t]{2,}/g, " ").trim();
        const letters = (text.match(/[A-Za-z]/g) || []).length;
        if (letters < 30) {
          showScanModal("这份 PDF 没有文字层（扫描版/图片版），浏览器无法直接提取文本。");
          return;
        }
        handleUploadText(text, file.name.replace(/\.pdf$/i, ""));
      }
      readPage();
    }).catch(function (err) {
      showScanModal("PDF 读取失败：" + ((err && err.message) || "未知错误"));
    });
  };
  reader.readAsArrayBuffer(file);
}
function showScanModal(msg) {
  $("#scanMsg").textContent = msg || "";
  $("#scanCmd").textContent = 'python3 tools/pdf2txt.py "你的课文.pdf"';
  $("#scanModal").classList.remove("hidden");
}
function closeScanModal() { $("#scanModal").classList.add("hidden"); }
function handleUploadText(text, name) {
  if (!text || !text.trim()) { toast("文件是空的哦"); return; }
  const dup = builtinUnitOfTitle(name || "");
  if (dup) { toast("「" + dup.toUpperCase() + "」已内置（含视频、课件与全套练习），请直接从顶部选课器学习"); return; }
  if (text.length > 200000) text = text.slice(0, 200000);
  const model = buildCustom(text, name || "我的课文");
  saveJSON(K_CUSTOM, { title: model.title, rawText: text, meanings: {}, createdAt: model.id });
  S.custom = model;
  refreshLessonSel();
  toast("解析完成：词汇 " + model.words.length + " · 生词 " + model.unknowns.length + " · 短语 " + model.phrases.length + " · 句式 " + model.patterns.length + " · 句子 " + model.sentences.length);
  setTab("lesson");
}
/* 地址栏 ?admin=1 表示"这次直接进管理页" */
function wantsAdmin() {
  try { return /[?&]admin=1\b/.test(location.search || ""); } catch (e) { return false; }
}

/* 顶栏的"上传课文 / 粘贴文本"只在管理页出现，孩子平时看不到 */
function syncAdminChrome() {
  const on = (S.tab === "admin");
  ["#btnUpload", "#btnPaste"].forEach(function (sel) {
    const b = $(sel);
    if (b) b.classList.toggle("hidden", !on);
  });
}

/* 导航栏：管理页只有"当前正停在管理页"时才出现自己的标签，孩子平时看不到 */
function renderTabs() {
  const tabs = $("#tabs");
  if (!tabs) return;
  tabs.innerHTML = "";
  const list = (S.tab === "admin") ? TABS.concat([ADMIN_TAB]) : TABS;
  list.forEach(function (t) {
    const sp = t[1].indexOf(" ");
    const ico = t[1].slice(0, sp), label = t[1].slice(sp + 1);
    const b = document.createElement("button");
    b.className = "tab"; b.setAttribute("data-tab", t[0]);
    b.innerHTML = '<span class="t-ico">' + ico + '</span><span class="t-label">' + label + '</span>';
    b.onclick = function () { setTab(t[0]); };
    tabs.appendChild(b);
  });
  const cur = $('.tab[data-tab="' + S.tab + '"]');
  $all(".tab").forEach(function (x) { x.classList.remove("active"); });
  if (cur) cur.classList.add("active");
}

/* ---- 与内置单元重复的自定义课文自动去重 ----
   用户曾在管理页上传 Unit 2 课本，与内置 Unit 2 内容重复，选课器出现两个 Unit 2。
   这里识别标题中的单元编号/单元名，清除重复的自定义槽位，保留功能完整的内置单元。 */
const BUILTIN_UNIT_MATCH = [
  { id: "unit1", re: /unit\s*1\b|what'?s on your plate|我的盘子/i },
  { id: "unit2", re: /unit\s*2\b|a green life|绿色生活/i },
  { id: "unit3", re: /unit\s*3\b|happy together|快乐共处/i },
  { id: "unit4", re: /unit\s*4\b|a better me|更好的我/i },
  { id: "unit5", re: /unit\s*5\b|look into the future|展望未来/i },
  { id: "unit6", re: /unit\s*6\b|enjoy the festivals|欢度节日/i }
];
function builtinUnitOfTitle(title) {
  const t = String(title || "");
  for (let i = 0; i < BUILTIN_UNIT_MATCH.length; i++) {
    if (BUILTIN_UNIT_MATCH[i].re.test(t)) return BUILTIN_UNIT_MATCH[i].id;
  }
  return null;
}
function dropDuplicateCustom(silent) {
  const saved = loadJSON(K_CUSTOM, null);
  if (!saved || !saved.rawText) return false;
  const hit = builtinUnitOfTitle(saved.title || "");
  if (!hit) return false;
  saveJSON(K_CUSTOM, null);
  S.custom = null; S.customCache = null;
  S.unit = hit;
  const cfg = loadJSON(K_SETTINGS, {}); cfg.unit = hit;
  saveJSON(K_SETTINGS, cfg);
  if (!silent) {
    try { toast("已清除与内置 " + hit.toUpperCase() + " 重复的自定义课文，保留内置课程"); } catch (e) { }
  }
  return true;
}

function refreshLessonSel() {
  const sel = $("#lessonSel");
  if (!sel) return;
  sel.innerHTML = "";
  const add = function (val, label) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = label;
    sel.appendChild(o);
  };
  add("unit1", "📙 内置 Unit 1 · What's on your plate?");
  add("unit2", "📕 内置 Unit 2 · A green life");
  add("unit3", "📘 内置 Unit 3 · Happy together");
  add("unit4", "📗 内置 Unit 4 · A better me");
  add("unit5", "📓 内置 Unit 5 · Look into the future");
  add("unit6", "📔 内置 Unit 6 · Enjoy the festivals");
  const custom = S.custom || S.customCache;
  if (custom) add("custom", "📄 我的课文：" + custom.title);
  sel.value = S.custom ? "custom" : ((["unit1", "unit2", "unit4", "unit5", "unit6"].indexOf(S.unit) >= 0) ? S.unit : "unit3");
}
const UNIT_TITLES = { unit1: "Unit 1 · What's on your plate?", unit2: "Unit 2 · A green life", unit3: "Unit 3 · Happy together", unit4: "Unit 4 · A better me", unit5: "Unit 5 · Look into the future", unit6: "Unit 6 · Enjoy the festivals" };
function switchLesson(which) {
  if ((which === "unit1" || which === "unit2" || which === "unit4" || which === "unit5" || which === "unit6") && !unitsReady()) {
    try { toast("正在载入 " + (UNIT_TITLES[which] || which) + " …"); } catch (e) {}
    ensureUnits(function () { switchLesson(which); });
    return;
  }
  stopSpeak();
  if (which === "unit1" || which === "unit2" || which === "unit3" || which === "unit4" || which === "unit5" || which === "unit6") {
    if (S.custom) S.customCache = S.custom;   /* 暂存自定义课文，便于再切回 */
    S.custom = null;
    S.unit = which;
    saveJSON(K_SETTINGS, { rate: S.rate, autoSpeak: S.autoSpeak, voiceMode: S.voiceMode, unit: S.unit });
    S.sceneId = null; S.sceneLine = 0; S.quiz = null; S.lessonMode = null;
    refreshLessonSel();
    const t = (S.tab && S.tab !== "admin") ? S.tab : "lesson";
    setTab(t);
    toast("已切换到 " + (UNIT_TITLES[which] || which));
  } else if (which === "custom") {
    if (S.customCache && !S.custom) {
      S.custom = S.customCache;
      S.sceneId = null; S.sceneLine = 0; S.quiz = null; S.lessonMode = null;
      refreshLessonSel();
      setTab("lesson");
    }
  }
}

/* ================= 管理后台：装载课文 / 图片 / 音频 ================= */
/* 设计：静态网站没有服务器，但"后台"体现在两件事上——
   1) 管理页里一次性上传课文、图片、音频，自动分解成 10 个学习板块；
   2) 点"装载到学习页"后，内容写入本机存储，关掉网页再打开还在，可反复复习。
   上传的图片/音频保存在浏览器 IndexedDB（不限大小的空间），localStorage 只存文字。 */

const DB_NAME = "eclass.media.v1";
const DB_STORE = "blobs";
let _dbPromise = null;

function openMediaDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise(function (resolve) {
    if (typeof indexedDB === "undefined") { resolve(null); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, 1); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = function () {
      try { req.result.createObjectStore(DB_STORE); } catch (e) { }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { resolve(null); };
  });
  return _dbPromise;
}
function dbPut(key, blob) {
  return openMediaDB().then(function (db) {
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(blob, key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
      tx.onabort = function () { resolve(false); };
    });
  });
}
function dbGet(key) {
  return openMediaDB().then(function (db) {
    if (!db) return null;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readonly");
      const rq = tx.objectStore(DB_STORE).get(key);
      rq.onsuccess = function () { resolve(rq.result || null); };
      rq.onerror = function () { resolve(null); };
    });
  });
}
function dbDel(key) {
  return openMediaDB().then(function (db) {
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  });
}
function dbKeys() {
  return openMediaDB().then(function (db) {
    if (!db) return [];
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readonly");
      const rq = tx.objectStore(DB_STORE).getAllKeys();
      rq.onsuccess = function () { resolve(rq.result || []); };
      rq.onerror = function () { resolve([]); };
    });
  });
}
function dbClear() {
  return openMediaDB().then(function (db) {
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).clear();
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  });
}

/* ---- 待装载的草稿（管理页里编辑的内容） ---- */
const K_DRAFT = "eclass.draft.v1";
const ADMIN = { text: "", title: "", imgs: [], auds: [], parsing: false, lostImgs: 0, lostAuds: 0 };

function adminMeta(list) {
  return (list || []).map(function (x) { return { name: x.name, size: x.size }; });
}
function adminDraftLoad() {
  const d = loadJSON(K_DRAFT, null);
  if (!d) return;
  ADMIN.text = d.text || "";
  ADMIN.title = d.title || "";
  /* 刷新后原来的文件对象已经失效，只恢复名字用于提示；需要重新选择文件 */
  ADMIN.imgs = [];
  ADMIN.auds = [];
  ADMIN.lostImgs = (d.imgs || []).length;
  ADMIN.lostAuds = (d.auds || []).length;
}

function adminLog(msg, cls) {
  const box = $("#adminLog");
  if (!box) return;
  const line = document.createElement("div");
  line.className = "al-line " + (cls || "");
  line.innerHTML = msg;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

/* ---- 解析预览：把课文"分解"成板块，先给用户看 ---- */
function adminParse() {
  const ta = $("#adminText");
  const titleIn = $("#adminTitle");
  const text = (ta ? ta.value : "").trim();
  if (!text) { adminLog("⚠️ 请先粘贴或上传课文内容。", "warn"); toast("还没有课文内容"); return null; }
  const title = (titleIn && titleIn.value.trim()) || "我的课文";
  ADMIN.text = text.slice(0, 200000);
  ADMIN.title = title;
  let model;
  try {
    model = buildCustom(ADMIN.text, title);
  } catch (e) {
    adminLog("❌ 解析失败：" + esc(String(e && e.message || e)), "bad");
    return null;
  }
  ADMIN.model = model;
  saveJSON(K_DRAFT, { text: ADMIN.text, title: title, imgs: adminMeta(ADMIN.imgs), auds: adminMeta(ADMIN.auds) });
  renderAdminPreview(model);
  return model;
}

function renderAdminPreview(m) {
  const box = $("#adminPreview");
  if (!box) return;
  const secs = m.unitText || [];
  let h = '';
  h += '<div class="ap-grid">';
  const cards = [
    ["📚 学习板块", secs.length + " 块", "共 " + secs.reduce(function (a, s) { return a + s.lines.length; }, 0) + " 句"],
    ["🔤 词汇", m.words.length + " 个", "自动识别核心单词"],
    ["🧩 生词", m.unknowns.length + " 个", "需要你补中文意思"],
    ["💬 短语", m.phrases.length + " 条", "课文里出现的常用搭配"],
    ["📐 句式", m.patterns.length + " 类", "可用来练语法与替换"],
    ["❓ 练习题", (m.grammarQs.length + m.passages.length) + " 道", "语法 " + m.grammarQs.length + " · 阅读 " + m.passages.length]
  ];
  cards.forEach(function (c) {
    h += '<div class="ap-card"><div class="ap-k">' + c[0] + '</div><div class="ap-v">' + esc(c[1]) + '</div><div class="ap-n">' + esc(c[2]) + '</div></div>';
  });
  h += '</div>';

  h += '<div class="ap-secs">';
  secs.forEach(function (sec, i) {
    h += '<div class="ap-sec"><div class="ap-sec-t">' + sec.icon + ' ' + esc(sec.title) +
         '<span class="ap-sec-n">' + sec.lines.length + ' 句</span></div>';
    sec.lines.slice(0, 3).forEach(function (l) {
      h += '<div class="ap-line">' + esc(l.en) + '</div>';
    });
    if (sec.lines.length > 3) h += '<div class="ap-more">… 还有 ' + (sec.lines.length - 3) + ' 句</div>';
    h += '</div>';
  });
  h += '</div>';

  /* 图片 / 音频匹配情况 */
  const imgN = ADMIN.imgs.length, audN = ADMIN.auds.length;
  h += '<div class="ap-assets">';
  h += '<div class="ap-asset' + (imgN ? " ok" : "") + '">🖼 图片：' + (imgN ? imgN + " 张，已按顺序分配到 " + Math.min(imgN, secs.length) + " 个板块" : "未上传（课文页不显示页面图）") + '</div>';
  h += '<div class="ap-asset' + (audN ? " ok" : "") + '">🎵 音频：' + (audN ? audN + " 个，可在听力页播放" : "未上传（将用系统朗读替代）") + '</div>';
  h += '</div>';
  box.innerHTML = h;
  box.classList.remove("hidden");
  const go = $("#adminGo");
  if (go) go.disabled = false;
}

/* ---- 选择图片 / 音频 ---- */
function adminAddImages(files) {
  const arr = Array.prototype.slice.call(files || []);
  let added = 0;
  arr.forEach(function (f) {
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name)) return;
    /* 同一个文件重复选择时不重复添加（change 可能被触发两次） */
    const dup = ADMIN.imgs.some(function (x) { return x.name === f.name && x.size === f.size; });
    if (dup) return;
    ADMIN.imgs.push({ name: f.name, size: f.size, blob: f, url: URL.createObjectURL(f) });
    added++;
  });
  if (added) { ADMIN.imgs.sort(function (a, b) { return a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true }); }); }
  if (added) ADMIN.lostImgs = 0;
  renderAdminAssets();
  if (added) adminLog("🖼 已加入 " + added + " 张图片（按文件名排序）。");
  else if (arr.length) adminLog("⚠️ 没有可用的图片文件（支持 jpg / png / webp）。", "warn");
}
function adminAddAudios(files) {
  const arr = Array.prototype.slice.call(files || []);
  let added = 0;
  arr.forEach(function (f) {
    if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|wav|ogg|aac)$/i.test(f.name)) return;
    const dup = ADMIN.auds.some(function (x) { return x.name === f.name && x.size === f.size; });
    if (dup) return;
    ADMIN.auds.push({ name: f.name, size: f.size, blob: f, url: URL.createObjectURL(f) });
    added++;
  });
  if (added) { ADMIN.auds.sort(function (a, b) { return a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true }); }); }
  if (added) ADMIN.lostAuds = 0;
  renderAdminAssets();
  if (added) adminLog("🎵 已加入 " + added + " 个音频（按文件名排序）。");
  else if (arr.length) adminLog("⚠️ 没有可用的音频文件（支持 mp3 / m4a / wav）。", "warn");
}
function adminRemoveImg(i) {
  const it = ADMIN.imgs[i];
  if (it && it.url) URL.revokeObjectURL(it.url);
  ADMIN.imgs.splice(i, 1);
  renderAdminAssets();
}
function adminRemoveAud(i) {
  const it = ADMIN.auds[i];
  if (it && it.url) URL.revokeObjectURL(it.url);
  ADMIN.auds.splice(i, 1);
  renderAdminAssets();
}
function fmtSize(n) {
  if (!n) return "0 KB";
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}
function renderAdminAssets() {
  const ib = $("#adminImgs");
  const ab = $("#adminAuds");
  if (ib) {
    if (!ADMIN.imgs.length) ib.innerHTML = '<div class="as-none">' +
      (ADMIN.lostImgs ? '刷新页面后，之前选的 ' + ADMIN.lostImgs + ' 张图片需要重新选择（浏览器不允许脚本保留本地文件的访问权）。' :
       '还没有图片。建议上传课本页面图，文件名带序号（如 01.jpg、02.jpg），会按顺序对应第 1、2… 个板块。') + '</div>';
    else {
      let h = '';
      ADMIN.imgs.forEach(function (it, i) {
        h += '<div class="as-item"><button class="as-del" data-delimg="' + i + '" title="移除">✕</button>' +
             '<img class="as-thumb" src="' + it.url + '" alt=""><div class="as-name">' + esc(it.name) + '</div>' +
             '<div class="as-meta">第 ' + (i + 1) + ' 页 · ' + fmtSize(it.size) + '</div></div>';
      });
      ib.innerHTML = h;
    }
    $all("[data-delimg]", ib).forEach(function (b) {
      b.onclick = function () { adminRemoveImg(+b.getAttribute("data-delimg")); };
    });
  }
  if (ab) {
    if (!ADMIN.auds.length) ab.innerHTML = '<div class="as-none">' +
      (ADMIN.lostAuds ? '刷新页面后，之前选的 ' + ADMIN.lostAuds + ' 个音频需要重新选择。' :
       '还没有音频。上传后可以在"听力"页播放课本原声；不上传也可以，会用系统朗读代读。') + '</div>';
    else {
      let h = '';
      ADMIN.auds.forEach(function (it, i) {
        h += '<div class="as-item aud"><button class="as-del" data-delaud="' + i + '" title="移除">✕</button>' +
             '<div class="as-aud-name">🎵 ' + esc(it.name) + '</div>' +
             '<div class="as-meta">第 ' + (i + 1) + ' 段 · ' + fmtSize(it.size) + '</div></div>';
      });
      ab.innerHTML = h;
    }
    $all("[data-delaud]", ab).forEach(function (b) {
      b.onclick = function () { adminRemoveAud(+b.getAttribute("data-delaud")); };
    });
  }
  const cnt = $("#adminCount");
  if (cnt) cnt.textContent = "图片 " + ADMIN.imgs.length + " · 音频 " + ADMIN.auds.length;
}

/* ---- 装载：把草稿变成"当前学习的这一课" ---- */
function adminActivate() {
  const m = ADMIN.model || adminParse();
  if (!m) return;
  const btn = $("#adminGo");
  if (btn) { btn.disabled = true; btn.textContent = "装载中…"; }
  adminLog("⏳ 正在保存图片与音频到本机…");

  const saveMedia = function (list, prefix) {
    const out = [];
    let chain = Promise.resolve();
    list.forEach(function (it, i) {
      const key = "lesson/" + prefix + "_" + pad2(i + 1) + "/" + it.name;
      chain = chain.then(function () { return dbPut(key, it.blob); })
        .then(function (ok) {
          out.push({ name: it.name, size: it.size, url: it.url, blobUrl: it.url, key: ok ? key : "", saved: !!ok });
        });
    });
    return chain.then(function () { return out; });
  };

  Promise.all([
    saveMedia(ADMIN.imgs, "img"),
    saveMedia(ADMIN.auds, "aud")
  ]).then(function (res) {
    const imgs = res[0], auds = res[1];
    const savedImgs = imgs.filter(function (x) { return x.saved; });
    const savedAuds = auds.filter(function (x) { return x.saved; });
    adminLog("✅ 图片 " + savedImgs.length + "/" + imgs.length + "，音频 " + savedAuds.length + "/" + auds.length + " 已保存。",
      (savedImgs.length === imgs.length && savedAuds.length === auds.length) ? "" : "warn");

    /* 把图片/音频挂到模型上 */
    applyMediaToModel(m, imgs, auds);

    /* 音频自动切句对齐：把上传的原声切成一问一段，绑到课文每句话上，
       这样点课文里任意一句都能放原声，不再依赖 TTS。 */
    return alignAllTracks(m, auds.map(function (x, i) { return { url: x.url, blob: ADMIN.auds[i] && ADMIN.auds[i].blob, name: x.name }; }))
      .then(function (okN) {
        if (okN > 0) adminLog("🎯 原声已对齐 " + okN + " 句课文（点课文里的 🔊 就放原声）。", "ok");
        else if (auds.length) adminLog("⚠️ 音频没能自动对齐（可能是纯音乐或音量太低），课文将用系统朗读。", "warn");
        return true;
      });
  }).then(function (res) {
    /* 存文字部分（可恢复），媒体另存 IndexedDB 的 key */
    const rec = {
      title: m.title,
      rawText: ADMIN.text,
      meanings: {},
      createdAt: m.id,
      assets: {
        imgs: (ADMIN.imgs || []).map(function (x, i) { return { name: x.name, size: x.size, key: "lesson/img_" + pad2(i + 1) + "/" + x.name }; }),
        auds: (ADMIN.auds || []).map(function (x, i) { return { name: x.name, size: x.size, key: "lesson/aud_" + pad2(i + 1) + "/" + x.name }; })
      },
      /* 句子级音频索引跟着一起存，刷新后可恢复 */
      lineAudio: m.lineAudio || {}
    };
    const dupUnit = builtinUnitOfTitle(ADMIN.title || m.title || "");
    if (dupUnit) {
      adminLog("⚠️ 「" + dupUnit.toUpperCase() + "」已内置（含视频、课件与全套练习），不再重复装载自定义课文。", "warn");
      toast("该单元已内置，无需重复上传");
      return;
    }
    saveJSON(K_CUSTOM, rec);
    S.custom = m;
    S.customCache = m;
    S.sceneId = null;
    S.sceneLine = 0;
    refreshLessonSel();
    adminLog("🎉 已装载！现在可以去各个学习页了。", "ok");
    toast("装载完成：" + m.unitText.length + " 个板块 · 词汇 " + m.words.length + " · 图片 " + (ADMIN.imgs || []).length + " · 音频 " + (ADMIN.auds || []).length);
    if (btn) { btn.disabled = false; btn.textContent = "✅ 装载到学习页"; }
    setTimeout(function () { setTab("lesson"); }, 350);
    return true;
  }).catch(function (e) {
    adminLog("❌ 装载失败：" + esc(String(e && e.message || e)), "bad");
    if (btn) { btn.disabled = false; btn.textContent = "✅ 装载到学习页"; }
  });
}

/* 把所有上传的音频逐段切句，映射到课文句子。
   两种用法：
   ① 一句一个文件（01.mp3 / 第1句.mp3…）：文件序号直接对应句子序号，最准；
   ② 整段录音（unit2.mp3）：用能量检测切开，再按板块/句数分配。 */
function alignAllTracks(m, tracks) {
  const sents = (m.sentences || []).slice();
  if (!tracks.length || !sents.length) return Promise.resolve(0);

  /* ① 先判断是不是"一句一个文件"：文件名都带序号，且文件数接近句数 */
  const numbered = tracks.map(function (t, i) {
    const mm = /(\d{1,3})/.exec(String(t.name || "").replace(/\.[^.]+$/, ""));
    return { t: t, n: mm ? parseInt(mm[1], 10) : null, i: i };
  });
  const allNum = numbered.every(function (x) { return x.n !== null; });
  const uniq = {};
  numbered.forEach(function (x) { if (x.n !== null) uniq[x.n] = 1; });
  const distinct = Object.keys(uniq).length;
  /* 文件数 ≥ 句数的 60%，且序号互不相同 → 认定是"逐句音频" */
  if (allNum && distinct === numbered.length && numbered.length >= Math.ceil(sents.length * 0.6)) {
    numbered.sort(function (a, b) { return a.n - b.n; });
    m.lineAudio = {};
    let n = 0;
    numbered.forEach(function (x, k) {
      /* 序号从 1 开始：第 n 号文件 → 第 (n-1) 句；超出的按顺序补 */
      const idx = (x.n >= 1 && x.n <= sents.length) ? (x.n - 1) : k;
      const s = sents[idx];
      if (!s) return;
      /* 整段文件直接用，不做切分 */
      m.lineAudio[String(s)] = { src: x.t.url, start: 0, end: null, track: x.i };
      n++;
    });
    /* 兜底：文件比句子少时（比如 5 句只传了 4 个音频），剩下的句子
       合并到最后一个音频整段播，避免那几句又退化成"没声音"。
       宁可能重复听一遍，也好过点不出声。 */
    if (n < sents.length && numbered.length) {
      const last = numbered[numbered.length - 1];
      sents.forEach(function (s) {
        if (!m.lineAudio[String(s)]) {
          m.lineAudio[String(s)] = { src: last.t.url, start: 0, end: null, track: last.i };
          n++;
        }
      });
    }
    return Promise.resolve(n);
  }

  /* ② 整段录音：按板块切句 */
  const secs = m.unitText || [];
  /* 句子 → 它属于第几个板块 */
  const secOf = {};
  secs.forEach(function (sec, si) {
    (sec.lines || []).forEach(function (l) { if (l.en) secOf[String(l.en)] = si; });
  });
  m.lineAudio = {};
  const jobs = tracks.map(function (t, ti) {
    /* 这个音频要覆盖的句子：优先本板块的，板块不存在就给全部 */
    const mine = sents.filter(function (s) {
      if (!secs.length) return true;
      const si = secOf[String(s)];
      if (si == null) return ti === 0;                 /* 不在板块里的句子归第 1 个音频 */
      return ti < tracks.length - 1 ? si === ti : si >= ti;
    });
    if (!mine.length) return Promise.resolve(0);
    return alignAudioToSentences(t.blob || t.url, mine).then(function (r) {
      if (!r || !r.map) return 0;
      let n = 0;
      Object.keys(r.map).forEach(function (key) {
        const seg = r.map[key];
        if (!seg) return;
        m.lineAudio[key] = { src: t.url, blobKey: "", start: seg.start, end: seg.end, track: ti };
        n++;
      });
      return n;
    }).catch(function () { return 0; });
  });
  return Promise.all(jobs).then(function (ns) {
    return ns.reduce(function (a, b) { return a + b; }, 0);
  });
}

/* 把上传的图片/音频装进模型：scenePages / tracks / sectionImages */
/* ---- 单词/短语音频自动挂载 ----
   课本配套音频的常见命名：<词>_朗读.mp3、<词>_发音a.mp3、<词>_例句.mp3、<词>_释义.mp3。
   下划线结尾的多词条目（take_off → take off、turn_into → turn into）也一并支持。
   挂到 w.audio 后，词汇页会出现「真人」徽章、听音选词题会优先用真声，
   和内置 Unit 3 完全走同一条路径。 */
const WORD_AUDIO_KINDS = {
  "朗读": "word", "发音a": "alt", "例句": "ex", "释义": "zh"
};
/* 各单元常见主题词的中文释义补丁。
   DICT 是给通用课文用的常用词库，教材单元里的主题词（环保、节日、科技…）
   往往不在里面；家长上传单词音频时这些词会进词汇表但缺中文，
   这里补齐，取不到才提示家长自行填写。 */
const TOPIC_ZH = {
  /* Unit 2 · A green life（环保主题） */
  "recycle": "回收利用", "recycling": "回收（的）", "plastic": "塑料；塑料的",
  "metal": "金属", "paper": "纸", "newspaper": "报纸", "newspapers": "报纸（复数）",
  "bottle": "瓶子", "bottles": "瓶子（复数）", "can": "易拉罐；罐头", "cans": "易拉罐（复数）",
  "box": "盒子；箱子", "boxes": "盒子（复数）", "waste": "废物；浪费", "rubbish": "垃圾",
  "litter": "垃圾；乱扔", "earth": "地球", "land": "陆地；土地", "sea": "海；海洋",
  "ocean": "海洋", "air": "空气", "clean": "干净的；打扫", "cleaner": "更干净的",
  "green": "绿色的；环保的", "greener": "更环保的", "plant": "种植；植物",
  "tree": "树", "trees": "树（复数）", "flower": "花", "garden": "花园",
  "flat": "平的；扁的", "useful": "有用的", "useless": "无用的",
  "throw": "扔；抛", "throw away": "扔掉", "take off": "取下；脱下",
  "cut down": "减少；砍倒", "turn into": "变成", "turn off": "关掉",
  "pick up": "捡起", "use up": "用完", "give away": "送掉；捐赠",
  "again": "再一次", "own": "自己的", "each": "每个", "each other": "互相",
  "beginning": "开始；开端", "ending": "结束；结尾", "part": "部分",
  "step": "步骤", "steps": "步骤（复数）", "way": "方法；路", "ways": "方法（复数）",
  "action": "行动", "difference": "不同；差别", "world": "世界",
  "life": "生活；生命", "live": "生活；居住", "lives": "生活（复数）",
  "shop": "商店；购物", "seat": "座位", "desk": "书桌", "chessboard": "棋盘",
  "over": "在……上方；超过", "off": "离开；关掉", "into": "进入",
  "yours": "你的（东西）", "mine": "我的（东西）", "ours": "我们的（东西）",
  "chess": "国际象棋", "milk box": "牛奶盒", "bottle cap": "瓶盖",
  "poster": "海报", "safe": "安全的", "warm": "温暖的", "beautiful": "美丽的",
  "keep": "保持；保存", "help": "帮助", "need": "需要", "move": "移动；搬",
  "different": "不同的", "important": "重要的", "easy": "容易的",
  "day": "天；日", "every day": "每天", "every year": "每年",
  "as": "作为；如同", "from": "来自", "with": "和……一起",
  "around the world": "全世界", "Green Life": "绿色生活",
  /* Unit 4 · A better me（目标与计划主题） */
  "goal": "目标", "goals": "目标（复数）", "survey": "调查",
  "top": "顶部的；最好的", "complete": "完成；完整的",
  "hurry": "匆忙；赶快", "hurry up": "快点",
  "match": "比赛；匹配", "medicine": "药", "record": "纪录；记录",
  "set": "创造（纪录）；放置", "set a record": "创造纪录",
  "sell": "卖；出售", "test": "测验；测试",
  "metre": "米", "metres": "米（复数）", "metre run": "米跑",
  "november": "十一月", "october": "十月",
  "be late for school": "上学迟到", "be late for": "……迟到",
  "be going to": "打算；将要", "work hard": "努力",
  "join the team": "加入队伍", "make a plan": "制定计划",
  "wish": "愿望；希望", "wishes": "愿望（复数）",
  "better": "更好的", "a better me": "更好的我",
  "fail": "失败；不及格", "succeed": "成功",
  "afraid": "害怕的；恐怕", "be afraid of": "害怕……",
  "try again": "再试一次", "try it out": "试一试",
  "start": "开始", "keep going": "继续前进",
  "balance": "平衡", "keep your balance": "保持平衡",
  "move": "移动；搬家", "keep moving": "继续前进",
  "famous": "著名的", "quote": "名言", "bookmark": "书签"
};
function topicZh(w) {
  const k = String(w || "").toLowerCase().replace(/\s+/g, " ").trim();
  return TOPIC_ZH[k] || "";
}

/* ================= Unit 2 教材原声时间轴（人工核对） =================
   这 4 个音频是课本配套原声，里除了课文正文还夹着 "Activity 1 / Read and answer"
   之类的指令语。下面按【音频文件名关键字 → [[起秒, 止秒, 课文原句], …]】记录
   真正属于课文正文的片段；对齐时按句子文本匹配（忽略大小写和标点），
   命中就把该句的 🔊 绑到这段音频上。

   这样做的价值：不用在浏览器里跑语音识别，也能让点课文任意一句都出真人原声。
   家长上传同类命名（Unit2_Start_up…）的音频时自动套用；
   也支持日后把新单元的识别结果追加进来。 */
const UNIT2_LINE_TIMELINE = {
  "start_up": [
    [1.73, 2.66, "A green light."],
    [10.03, 12.04, "What do the children make?"],
    [13.37, 14.66, "Wait and see."],
    [16.53, 20.23, "The dress is too small for you."],
    [21.38, 21.99, "Mom."],
    [22.58, 24.71, "Don't throw it away."],
    [25.4, 27.89, "I can make use of it."],
    [28.86, 29.72, "Okay"],
    [30.93, 31.79, "Take it!"],
    [33.02, 34.69, "But what for?"],
    [35.8, 37.66, "Wait and see!"],
    [40.27, 41.24, "Grandpa!"],
    [41.83, 46.3, "Give those cans to me please. Sure"],
    [46.93, 48.5, "But what for?"],
    [49.33, 50.73, "Wait and see!"],
    [53.86, 56.9, "Don't throw away that box, Dad!"],
    [57.77, 59.6, "I want to use it!"],
    [60.51, 62.89, "Okay, you can keep it."],
    [63.45, 64.76, "But what for?"],
    [65.51, 67.29, "Wait and see!"],
    [69.95, 71.13, "Grandma?"],
    [72.04, 75.83, "Give that old shirt to me please."],
    [76.42, 77.76, "No problem."],
    [78.41, 79.79, "But what for?"],
    [80.79, 82.43, "Wait and see!"],
    [84.86, 87.48, "These are houses for birds."],
    [88.5, 91.8, "There are also places to keep them warm."],
    [92.93, 94.43, "I love it!"],
    [95.04, 98.22, "Now they have a better home."]
  ],
  "speed_up": [
    [6.75, 9.35, "How do we recycle milk boxes?"],
    [11.2, 13.11, "Milk Box Magic!"],
    [17.62, 22.28, "Each of us. has a box of milk. every day at school."],
    [23.23, 28.73, "we use over 150,000 milk boxes every year."],
    [29.66, 32.51, "But many of us just throw them away."],
    [34.42, 37.18, "Milk boxes have three parts."],
    [37.8, 38.28, "paper."],
    [38.99, 40.77, "plastic. and metal."],
    [41.99, 44.97, "Each pot can turn into something new."],
    [45.57, 49.4, "like newspapers. bottles and cans."],
    [50.93, 56.23, "It is easy to recycle a milk box. in just three steps."],
    [58.92, 62.38, "Open the milk box. and wash it with water."],
    [63.72, 64.08, "too."],
    [64.87, 66.05, "Make it flat."],
    [68.7, 71.21, "Put it into a recycling box."],
    [72.52, 76.44, "Now the milk box moves to a new beginning."],
    [78.59, 81.78, "Let's start now. for a green wool."],
    [83.23, 86.2, "Students. from class 502."]
  ],
  "fuel_up_1": [
    [7.67, 9.85, "Don't use plastic every day!"],
    [11.21, 12.48, "Bax and bottles!"],
    [13.13, 14.5, "desks and seats."],
    [15.35, 18.26, "Plastic makes life easy for you and me."],
    [19.61, 21.94, "but it's bad for the land and sea."],
    [22.95, 24.5, "to keep the world green."],
    [25.34, 27.2, "Don't use plastic every day!"],
    [28.46, 29.61, "Use things again!"],
    [30.72, 31.99, "Don't throw them away."],
    [89.55, 89.96, "you"]
  ],
  "fuel_up_3": [
    [6.29, 7.46, "Where are they?"],
    [10.95, 12.9, "That's 45 U.N."],
    [13.71, 15.81, "Would you like a plastic bag?"],
    [16.42, 17.74, "Yes please."],
    [18.31, 21.0, "No thanks. We have our own bag."],
    [21.83, 24.1, "Why do we bring our bag?"],
    [24.75, 27.99, "because we shouldn't use too much plastic."],
    [28.67, 31.96, "But plastic makes our life easy."],
    [32.97, 37.01, "It is useful. But it is bad for the earth."],
    [37.82, 43.71, "for example. Plastic in the sea can hurt many sea animals."],
    [44.35, 45.55, "That's bad."],
    [46.24, 51.31, "What other things can we do to cut down our use of plastic?"],
    [52.31, 55.57, "We can always bring our own water bottles."],
    [56.15, 57.46, "I can do that!"],
    [58.13, 58.78, "great."],
    [59.35, 63.89, "Remember. we should all take care of the Earth."]
  ]
};
/* 句子归一：小写、去标点、压空格 */
function lineKey(s) {
  let t = String(s || "").replace(/^\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*/, "");
  /* 对话行 "Dad: Yes." 里的说话人，录音里不会念出来；
     比对前先去掉，否则 "Yes." 这类短句永远配不上原声。 */
  t = t.replace(/^\s*[A-Z][A-Za-z]{1,12}(?:\s*(?:&|and)\s*[A-Z][A-Za-z]{1,12})?\s*[:：]\s*/, "");
  return t.toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    /* 日期写法归一：音频念 "Thursday the 11th of October"，
       课文写 "Thursday 11 October"。把序数后缀和多余的 the 去掉，
       两边才能对上（否则日记体的日期行永远没原声）。 */
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, "$1")
    .replace(/\bthe\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/* 按音频文件名猜它属于哪一段时间轴 */
function timelineKeyOf(name) {
  const n = String(name || "").toLowerCase();
  if (n.indexOf("fuel_up_3") >= 0 || n.indexOf("fuel up 3") >= 0) return "fuel_up_3";
  if (n.indexOf("fuel_up_1") >= 0 || n.indexOf("fuel up 1") >= 0) return "fuel_up_1";
  if (n.indexOf("speed_up") >= 0 || n.indexOf("speed up") >= 0) return "speed_up";
  if (n.indexOf("start_up") >= 0 || n.indexOf("start up") >= 0) return "start_up";
  return null;
}
/* 选哪一张时间轴表：按音频文件名里的单元号判断，
   都没写就跟着当前单元走。这样内置 Unit 4 和"家长上传的 Unit 2"
   可以各自有自己的一套对齐数据，互不干扰。 */
function timelineTableFor(name) {
  const n = String(name || "").toLowerCase();
  if (n.indexOf("unit6") >= 0) return (typeof UNIT6_LINE_TIMELINE !== "undefined") ? UNIT6_LINE_TIMELINE : {};
  if (n.indexOf("unit5") >= 0) return (typeof UNIT5_LINE_TIMELINE !== "undefined") ? UNIT5_LINE_TIMELINE : {};
  if (n.indexOf("unit4") >= 0) return (typeof UNIT4_LINE_TIMELINE !== "undefined") ? UNIT4_LINE_TIMELINE : {};
  if (n.indexOf("unit2") >= 0) return (typeof UNIT2_LINE_TIMELINE !== "undefined") ? UNIT2_LINE_TIMELINE : {};
  if (n.indexOf("unit1") >= 0) return (typeof UNIT1_LINE_TIMELINE !== "undefined") ? UNIT1_LINE_TIMELINE : {};
  /* 文件名没带单元号：按当前正在学的单元取 */
  const u = S && S.unit;
  if (u === "unit6" && typeof UNIT6_LINE_TIMELINE !== "undefined") return UNIT6_LINE_TIMELINE;
  if (u === "unit5" && typeof UNIT5_LINE_TIMELINE !== "undefined") return UNIT5_LINE_TIMELINE;
  if (u === "unit4" && typeof UNIT4_LINE_TIMELINE !== "undefined") return UNIT4_LINE_TIMELINE;
  if (u === "unit2" && typeof UNIT2_LINE_TIMELINE !== "undefined") return UNIT2_LINE_TIMELINE;
  if (u === "unit1" && typeof UNIT1_LINE_TIMELINE !== "undefined") return UNIT1_LINE_TIMELINE;
  return (typeof UNIT2_LINE_TIMELINE !== "undefined") ? UNIT2_LINE_TIMELINE : {};
}
/* 从音频文件名认出它属于哪个内置单元（取该单元的 META） */
function unitMetaOfName(name) {
  const n = String(name || "").toLowerCase();
  if (n.indexOf("unit6") >= 0 && typeof UNIT6_META !== "undefined") return UNIT6_META;
  if (n.indexOf("unit5") >= 0 && typeof UNIT5_META !== "undefined") return UNIT5_META;
  if (n.indexOf("unit4") >= 0 && typeof UNIT4_META !== "undefined") return UNIT4_META;
  if (n.indexOf("unit2") >= 0 && typeof UNIT2_META !== "undefined") return UNIT2_META;
  if (n.indexOf("unit1") >= 0 && typeof UNIT1_META !== "undefined") return UNIT1_META;
  return null;
}
/* 给整段音频起个看得懂的名字（听力页列表用）。
   以前一律叫"第 1 段原声"，家长根本分不清哪段是故事、哪段是韵诗。 */
function trackLabelOf(name) {
  const k = timelineKeyOf(name);
  const n = String(name || "");
  /* 内置单元自带标签（每个单元的课文标题不同，不能写死） */
  let meta = unitMetaOfName(n);
  if (!meta && S && (S.unit === "unit1" || S.unit === "unit2" || S.unit === "unit4" || S.unit === "unit5" || S.unit === "unit6")) meta = unitMetaOfName(S.unit);
  if (meta && meta.segLabels && k && meta.segLabels[k]) return meta.segLabels[k];
  if (k === "start_up") return "Start up（故事）";
  if (k === "speed_up") return "Speed up（短文）";
  if (k === "fuel_up_1") return "Fuel up（韵诗）";
  if (k === "fuel_up_3") return "Fuel up（听力）";
  if (/hit_it_big/i.test(n)) return "Hit it big（拓展）";
  if (/wrap_up/i.test(n)) return "Wrap up（复习）";
  if (/explore/i.test(n)) return "Let's explore（拓展阅读）";
  return "";
}
/* 用时间轴把音频片段绑到课文句子 */
/* 全局序列对齐（Needleman-Wunsch）。
   把"音频里的朗读顺序"和"课文句子顺序"当成两条序列做最优配对：
   两边都允许跳过（音频里有指令语、课文里有练习题），
   但不能交叉——这正好排除"后面的句子被绑到前面音频"这类错位。
   返回 [{ row: 音频段下标, cand: 课文句下标, score }]。 */
function alignSequences(rowKeys, candKeys) {
  const NR = rowKeys.length, NC = candKeys.length;
  if (!NR || !NC) return [];
  const MATCH_MIN = 0.55;
  const GAP_ROW = -0.85;   /* 跳过一段语音：较贵（多数是指令语） */
  const GAP_CAND = -0.02;  /* 跳过一句课文：很便宜（练习/说明很多） */
  const scoreOf = function (a, b) {
    if (!a || !b) return -1;
    if (a === b) return 1;
    if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) {
      const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
      if (ratio >= 0.5) return 0.86 * ratio + 0.12;
    }
    const s = similarity(a, b);
    return s >= MATCH_MIN ? s : -1;
  };
  /* 预处理相似度矩阵，避免 DP 里重复算 */
  const S = [];
  for (let i = 0; i < NR; i++) {
    S.push(new Float32Array(NC));
    for (let j = 0; j < NC; j++) S[i][j] = scoreOf(rowKeys[i], candKeys[j]);
  }
  const NEG = -1e9;
  const dp = [];
  const bt = [];
  for (let i = 0; i <= NR; i++) {
    dp.push(new Float32Array(NC + 1).fill(NEG));
    bt.push(new Int8Array(NC + 1));
  }
  dp[0][0] = 0;
  for (let j = 1; j <= NC; j++) { dp[0][j] = dp[0][j - 1] + GAP_CAND; bt[0][j] = 2; }
  for (let i = 1; i <= NR; i++) { dp[i][0] = dp[i - 1][0] + GAP_ROW; bt[i][0] = 1; }
  for (let i = 1; i <= NR; i++) {
    for (let j = 1; j <= NC; j++) {
      const s = S[i - 1][j - 1];
      const diag = s > 0 ? dp[i - 1][j - 1] + s : NEG;
      const up = dp[i - 1][j] + GAP_ROW;
      const left = dp[i][j - 1] + GAP_CAND;
      let best = diag, dir = 0;
      if (up > best) { best = up; dir = 1; }
      if (left > best) { best = left; dir = 2; }
      dp[i][j] = best;
      bt[i][j] = dir;
    }
  }
  /* 回溯 */
  const out = [];
  let i = NR, j = NC;
  while (i > 0 || j > 0) {
    const dir = bt[i][j];
    if (i > 0 && j > 0 && dir === 0) {
      out.push({ row: i - 1, cand: j - 1, score: S[i - 1][j - 1] });
      i--; j--;
    } else if (i > 0 && (dir === 1 || j === 0)) { i--; }
    else { j--; }
  }
  return out.reverse();
}
/* 用时间轴把音频片段绑到课文句子：按播放顺序做全局最优对齐 */
function applyUnitTimeline(m, auds) {
  if (!m || !auds || !auds.length) return 0;
  if (!m.lineAudio) m.lineAudio = {};

  /* 1) 课文侧：按文档顺序收集"能朗读的英文句子"，去重。
     音频是逐小句录的，句子级对齐最准；段落朗读时再把同段句子
     的区间合并（见 playParagraph），并校验覆盖度，避免"半段有声音"。 */
  const cand = [];
  const seenLine = {};
  const pushLine = function (s) {
    const t = String(s || "").trim();
    if (!t || !isSpeakableLine(t)) return;
    const k = lineKey(t);
    if (!k || seenLine[k]) return;
    seenLine[k] = 1;
    cand.push(t);
  };
  (m.unitText || []).forEach(function (sec) {
    (sec.lines || []).forEach(function (l) { if (l && l.en) pushLine(l.en); });
  });
  if (!cand.length) (m.sentences || []).forEach(pushLine);
  if (!cand.length) return 0;
  const candKeys = cand.map(lineKey);

  let n = 0;
  auds.forEach(function (it) {
    const k = timelineKeyOf(it.name);
    if (!k) return;
    const rows = (timelineTableFor(it.name)[k] || []).slice()
      .sort(function (a, b) { return a[0] - b[0]; });
    if (!rows.length) return;
    const rowKeys = rows.map(function (r) { return lineKey(r[2]); });
    const pairs = alignSequences(rowKeys, candKeys);
    /* 已经配上的音频段下标，用于判断"相邻的段有没有被别句占用" */
    const usedRow = {};
    pairs.forEach(function (p) { usedRow[p.row] = 1; });

    pairs.forEach(function (p) {
      const row = rows[p.row], target = cand[p.cand];
      if (!row || !target) return;
      if (m.lineAudio[target]) return;

      /* 关键：课本音频是"逐小句"录的，而课文句子常跨好几个小句。
         例如课文 "My father is ill, but my family has little money." 在音频里
         分成两段（"My father is ill." + "But my family has little money."）。
         只取其中一段，播放时前半句就被吞掉——孩子听到的和看到的对不上。
         所以这里把"紧挨着、且内容确实属于这句话"的相邻段一起纳入，
         起止覆盖整句。 */
      let start = row[0], end = row[1];
      const targetKey = lineKey(target);
      /* 这句话大概该有多长（秒）：按词数估，留足余量。
         没有这个上限，"Just start it today!" 会把后面整段重复朗读
         （30 秒）也吞进来，孩子要干等半分钟。 */
      const wordN = String(target).split(/\s+/).filter(Boolean).length;
      const maxDur = Math.max(2.6, wordN * 0.85 + 1.6);
      const tooLong = function (r) { return (r[1] - r[0]) > 12; };   /* 整段重复行，跳过 */
      const belongs = function (r) {
        if (tooLong(r)) return false;
        const k = lineKey(r[2]);
        if (!k) return false;
        if (targetKey.indexOf(k) >= 0) return true;      /* 这句是课文句子的一部分 */
        if (k.indexOf(targetKey) >= 0) return true;
        return similarity(k, targetKey) >= 0.72;
      };
      /* 往前扩 */
      for (let k = p.row - 1; k >= 0; k--) {
        if (usedRow[k]) break;
        if (rows[k][1] > start + 0.01) break;            /* 顺序不对就停 */
        if (!belongs(rows[k])) break;
        if ((end - rows[k][0]) > maxDur) break;
        start = rows[k][0];
      }
      /* 往后扩 */
      for (let k = p.row + 1; k < rows.length; k++) {
        if (usedRow[k]) break;
        if (rows[k][0] < end - 0.01) break;
        if (!belongs(rows[k])) break;
        if ((rows[k][1] - start) > maxDur) break;
        end = rows[k][1];
      }

      m.lineAudio[target] = {
        src: it.url, blobKey: it.key || "", start: start, end: end,
        track: -1, fromTimeline: true, spoken: row[2], conf: Math.round(p.score * 100) / 100
      };
      n++;
    });
  });
  return n;
}
/* 简易相似度：基于字符 3-gram 的 Jaccard，避免引入额外依赖 */
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = function (s) {
    const out = {};
    const t = " " + s + " ";
    for (let i = 0; i + 3 <= t.length; i++) out[t.substr(i, 3)] = 1;
    return out;
  };
  const ga = grams(a), gb = grams(b);
  const ka = Object.keys(ga), kb = Object.keys(gb);
  if (!ka.length || !kb.length) return 0;
  let inter = 0;
  ka.forEach(function (k) { if (gb[k]) inter++; });
  return inter / (ka.length + kb.length - inter);
}


function attachWordAudio(m, auds) {
  if (!m || !auds || !auds.length) return 0;
  /* 1) 先从文件名里解析出 { 词: {word/alt/ex/zh: url} } */
  const bucket = {};
  auds.forEach(function (it) {
    const nm = String(it.name || "").replace(/\.[^.]+$/, "");
    const mm = /^(.+?)_(朗读|发音a|例句|释义)$/.exec(nm);
    if (!mm) return;
    let key = mm[1].trim();
    if (!key) return;
    /* take_off → take off（多词条目） */
    if (key.indexOf("_") >= 0 && key.indexOf(" ") < 0) key = key.replace(/_/g, " ");
    const low = key.toLowerCase();
    bucket[low] = bucket[low] || { _label: key };
    const kind = WORD_AUDIO_KINDS[mm[2]];
    if (kind && !bucket[low][kind]) bucket[low][kind] = it.url;
  });
  const keys = Object.keys(bucket);
  if (!keys.length) return 0;
  /* 2) 把音频挂到词汇卡（m.words）和工作表（m.unknowns 里的词也能挂上） */
  let n = 0;
  /* blob: URL 只在当前页面有效，刷新后必死；所以"已有值就跳过"的守卫
     必须放过 blob:——否则恢复后仍指向旧 URL，点下去静默没声。 */
  const needSet = function (cur) {
    return !cur || /^blob:/i.test(String(cur));
  };
  const attach = function (w) {
    if (!w) return;
    const low = String(w.en || "").toLowerCase().replace(/\s+/g, " ").trim();
    const hit = bucket[low];
    if (!hit) return;
    w.audio = w.audio || {};
    if (hit.word && needSet(w.audio.word)) { w.audio.word = hit.word; n++; }
    if (hit.alt && needSet(w.audio.alt)) w.audio.alt = hit.alt;
    if (hit.ex && needSet(w.audio.ex)) w.audio.ex = hit.ex;
    if (hit.zh && needSet(w.audio.zh)) w.audio.zh = hit.zh;
    w.hasRealAudio = true;
  };
  (m.words || []).forEach(attach);
  /* 短语表也挂上（take off 这类以短语形式出现的条目） */
  (m.phrases || []).forEach(attach);
  /* 3) 生词本里的词（没有 zh 的）如果音频里有，顺手补上释义 */
  (m.unknowns || []).forEach(function (u) {
    const low = String(u.en || "").toLowerCase().replace(/\s+/g, " ").trim();
    const hit = bucket[low];
    if (!hit) return;
    attach(u);
    if (!u.zh && hit.zh) u.zh = "（见音频释义）";
  });
  /* 4) 反向补全：音频里有、但课文文本里没出现的词，也加进词汇表。
     课本的单词音频是"本单元全部生词"，即使课文正文没出现（比如只出现在练习里），
     也应该能跟着单元一起学。释义取 DICT，取不到就请家长补。 */
  const have = {};
  (m.words || []).forEach(function (w) { have[String(w.en || "").toLowerCase().replace(/\s+/g, " ").trim()] = 1; });
  keys.forEach(function (k) {
    if (have[k]) return;
    const hit = bucket[k];
    const label = hit._label || k;
    const zh = dictZh(label.toLowerCase()) || topicZh(label);
    const w = {
      en: label, pos: dictPos(label.toLowerCase()) || "", zh: zh,
      core: false, fromDict: !!zh, fromAudio: true, audio: {}
    };
    if (hit.word) w.audio.word = hit.word;
    if (hit.alt) w.audio.alt = hit.alt;
    if (hit.ex) w.audio.ex = hit.ex;
    if (hit.zh) w.audio.zh = hit.zh;
    m.words = m.words || [];
    m.words.push(w);
    have[k] = 1;
    n++;
  });
  /* 5) 收口：有"本单元单词音频"时，词汇表就只保留这些词。
     课本配套音频的单词集合 = 本单元生词表；其余词典词（to/the/and…）
     只是课文里出现的常用词，列出来只会让词汇页变成大杂烩。 */
  if (keys.length >= 3) {
    const keep = {};
    keys.forEach(function (k) { keep[k] = 1; });
    const filtered = (m.words || []).filter(function (w) {
      const k = String(w.en || "").toLowerCase().replace(/\s+/g, " ").trim();
      return !!keep[k];
    });
    if (filtered.length >= 3) m.words = filtered;
  }
  m.wordAudioCount = n;
  m.wordAudioKeys = keys;
  return n;
}

function applyMediaToModel(m, imgs, auds) {
  const secs = m.unitText || [];
  m.scenePages = {};
  m.sectionImages = {};
  /* 图片 ↔ 板块 的对应：
     - 文件名里带序号（01/1/p1/page1…）的，按序号对齐到板块；
     - 没序号就按上传顺序对齐；
     - 图片比板块少时，多出来的板块复用最后一张（而不是全塞第一张）；
     - 图片比板块多时，多出来的图不参与板块配图（但仍可用于"换画面"）。
     这样"第 3 张图配第 3 部分"是可预期的，不会因为板块重新切分而错位。 */
  const norm = imgs.map(function (it, i) {
    const nm = String(it.name || "");
    const mm = /(?:^|\D)(\d{1,2})(?:\D|$)/.exec(nm.replace(/\.[^.]+$/, ""));
    const n = mm ? parseInt(mm[1], 10) : NaN;
    return { it: it, order: (isFinite(n) && n >= 1) ? n : 0, idx: i };
  });
  const hasNum = norm.some(function (x) { return x.order > 0; });
  if (hasNum) norm.sort(function (a, b) {
    const ao = a.order || (a.idx + 1), bo = b.order || (b.idx + 1);
    return ao - bo;
  });
  norm.forEach(function (x, i) { m.sectionImages[i] = x.it.url; });
  norm.forEach(function (x, i) {
    if (i < Math.max(1, secs.length)) m.scenePages["p" + pad2(i + 1)] = x.it.url;
  });
  if (!imgs.length) m.scenePages.p01 = "";

  m.tracks = auds.map(function (it, i) {
    const label = trackLabelOf(it.name);
    const isWordFile = /^[a-z_ ']+_(朗读|发音a|例句|释义)$/i.test(String(it.name || "").replace(/\.[^.]+$/, ""));
    return {
      file: it.url, blobKey: it.key,
      title: label || ("第 " + (i + 1) + " 段原声"),
      zh: it.name, sec: i, dur: fmtSize(it.size),
      isSegment: !!label, isWordFile: isWordFile
    };
  });
  /* 单词级音频：文件名形如 shop_朗读.mp3 / take_off_例句.mp3 / off_释义.mp3。
     按 <词>_<类型> 解析后，把 URL 挂到词汇卡的 w.audio 上——和内置 Unit 3 的
     结构完全一致，所以词汇页、听音选词、真人徽章全都会自动生效。 */
  attachWordAudio(m, auds);
  /* 教材原声时间轴：4 个整段音频按已知时间点绑到课文句子（命中即用真人声） */
  const tlN = applyUnitTimeline(m, auds);
  if (tlN) m.timelineAligned = tlN;
  /* 音频 ↔ 句子 的对齐：每个 track 各自切成句子，按"该 track 覆盖哪几个板块"分配。
     没跑过对齐时 lineAudio 保持空，课文仍走 TTS。 */
  m.lineAudio = m.lineAudio || {};
  /* 每个情景绑自己那页图；板块数 > 图片数时，用最后一张兜底而不是第一张 */
  const lastUrl = imgs.length ? imgs[imgs.length - 1].url : "";
  (m.scenes || []).forEach(function (sc, si) {
    const own = m.sectionImages[si] || lastUrl;
    sc.pageImg = own;
    sc.hasImg = !!own;
    sc.imgIdx = si;
  });
  m.hasMedia = { imgs: imgs.length, auds: auds.length };
}

/* ---- 页面渲染 ---- */
function renderAdminTab() {
  const view = $("#view");
  if (!ADMIN.text) adminDraftLoad();
  if (!ADMIN.title) ADMIN.title = "";
  const cur = S.custom;
  let h = '';
  h += '<div class="tab-head card"><div class="tab-title">⚙️ 管理后台 · 装载新课文' +
       '<button class="btn btn-ghost btn-sm" id="adminExit" style="float:right">← 退出管理</button></div>';
  h += '<div class="hint">把课文内容、课本页面图、配套音频放在这里上传，系统会自动分解成<b>课文 / 词汇 / 短语 / 句式 / 语法 / 听力 / 生词本 / 综合测验 / 错题本</b> 九个学习板块，和内置 Unit 3 完全一样。装载后内容保存在本机，下次打开还能继续学、继续复习。</div>';
  if (cur) {
    h += '<div class="ad-cur">当前学习：<b>' + esc(cur.title) + '</b>（' + (cur.unitText ? cur.unitText.length : 0) + ' 个板块' +
         (cur.kind === "builtin" ? " · 内置课程" : "") + '）</div>';
  }
  h += '</div>';

  /* 第 1 步：课文文字 */
  h += '<div class="card ad-step"><div class="ad-h"><span class="ad-num">1</span>课文内容</div>';
  h += '<div class="ad-row"><label class="ad-lab" for="adminTitle">课文标题</label>' +
       '<input type="text" id="adminTitle" class="ad-input" placeholder="例如：Unit 4 我的周末" value="' + esc(ADMIN.title) + '"></div>';
  h += '<label class="ad-lab" for="adminText">课文文字（可直接粘贴，也可以上传 txt / pdf）</label>';
  h += '<textarea id="adminText" class="ad-textarea" placeholder="把课文粘贴到这里……&#10;&#10;英文句子会自动切分，识别出词汇、短语、句式和语法点。">' + esc(ADMIN.text) + '</textarea>';
  h += '<div class="ad-row ad-btns">';
  h += '<button class="btn btn-ghost btn-sm" id="adminPickTxt">📄 上传 txt / pdf</button>';
  h += '<input type="file" id="adminTxtFile" accept=".txt,.pdf,text/plain,application/pdf" class="hidden">';
  h += '<span class="ad-tip">没有文字时可以先用 PDF 转换脚本</span>';
  h += '</div></div>';

  /* 第 2 步：图片 */
  h += '<div class="card ad-step"><div class="ad-h"><span class="ad-num">2</span>课本图片（可选）' +
       '<span class="ad-badge" id="adminCount">图片 ' + ADMIN.imgs.length + ' · 音频 ' + ADMIN.auds.length + '</span></div>';
  h += '<div class="hint">一次可以选多张。文件名带序号（01.jpg、02.jpg…）会按顺序对应第 1、2… 个板块，用于"课文"页的配图。</div>';
  h += '<div class="ad-row ad-btns"><button class="btn btn-primary btn-sm" id="adminPickImg">🖼 选择图片</button>' +
       '<input type="file" id="adminImgFile" accept="image/*" multiple class="hidden"></div>';
  h += '<div class="as-list" id="adminImgs"></div></div>';

  /* 第 3 步：音频 */
  h += '<div class="card ad-step"><div class="ad-h"><span class="ad-num">3</span>配套音频（可选）</div>';
  h += '<div class="hint">可以不上传——没有音频时会用系统朗读（TTS）代读。<b>上传后系统会自动把音频切成一句一句，对到课文每句话上</b>：点课文里的 🔊 放的就是课本原声（带「真人」标记），不用再靠合成音。</div>';
  h += '<div class="hint">💡 想让对齐最准：<b>一句一个音频文件</b>（如 01.mp3、02.mp3…），或一段录音里<b>每句之间留半秒停顿</b>。整段连读也能用，系统会按句子长短估算时间点。</div>';
  h += '<div class="ad-row ad-btns"><button class="btn btn-primary btn-sm" id="adminPickAud">🎵 选择音频</button>' +
       '<input type="file" id="adminAudFile" accept="audio/*" multiple class="hidden"></div>';
  h += '<div class="as-list" id="adminAuds"></div></div>';

  /* 第 4 步：解析预览 */
  h += '<div class="card ad-step"><div class="ad-h"><span class="ad-num">4</span>分解预览</div>';
  h += '<div class="ad-row ad-btns"><button class="btn btn-primary" id="adminParse">🔍 解析课文，看看会分成哪些板块</button></div>';
  h += '<div class="admin-log" id="adminLog"></div>';
  h += '<div id="adminPreview" class="hidden"></div>';
  h += '<div class="ad-go"><button class="btn btn-primary btn-lg" id="adminGo" disabled>✅ 装载到学习页</button>' +
       '<button class="btn btn-ghost btn-sm" id="adminBack">↩ 回到内置 Unit 3</button></div></div>';

  view.innerHTML = h;
  renderAdminAssets();

  $("#adminTitle").oninput = function (e) { ADMIN.title = e.target.value; };
  $("#adminText").oninput = function (e) { ADMIN.text = e.target.value; };

  $("#adminPickTxt").onclick = function () { $("#adminTxtFile").click(); };
  $("#adminTxtFile").onchange = function (e) {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
      adminLog("📄 正在读取 PDF：" + esc(f.name));
      adminReadPdf(f);
    } else {
      readFileAsText(f, function (text) {
        $("#adminText").value = text;
        ADMIN.text = text;
        if (!$("#adminTitle").value) {
          const nm = f.name.replace(/\.[^.]+$/, "");
          $("#adminTitle").value = nm;
          ADMIN.title = nm;
        }
        adminLog("📄 已读入文字：" + text.length + " 个字符。");
      });
    }
  };
  $("#adminPickImg").onclick = function () { $("#adminImgFile").click(); };
  $("#adminImgFile").onchange = function (e) { adminAddImages(e.target.files); e.target.value = ""; };
  $("#adminPickAud").onclick = function () { $("#adminAudFile").click(); };
  $("#adminAudFile").onchange = function (e) { adminAddAudios(e.target.files); e.target.value = ""; };

  $("#adminParse").onclick = function () {
    adminParse();
    if (ADMIN.model) adminLog("✅ 解析完成：" + ADMIN.model.unitText.length + " 个板块，可以往下拖看预览。", "ok");
  };
  $("#adminGo").onclick = adminActivate;
  const ax = $("#adminExit");
  if (ax) ax.onclick = function () {
    try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) { }
    setTab("lesson");
  };
  $("#adminBack").onclick = function () {
    S.custom = null;
    saveJSON(K_CUSTOM, null);
    refreshLessonSel();
    toast("已切回内置 Unit 3");
    setTab("lesson");
  };
}

/* 管理页读 PDF（复用主流程的 pdf.js 逻辑，但写进管理页的文本框） */
function adminReadPdf(file) {
  if (typeof pdfjsLib === "undefined") {
    adminLog("⏳ 正在加载 PDF 解析组件…");
    const sc = document.createElement("script");
    sc.src = "pdfjs/pdf.min.js?v=20261024";
    sc.onload = function () { setTimeout(function () { adminReadPdf(file); }, 0); };
    sc.onerror = function () { adminLog("❌ 未找到 PDF 解析组件（pdfjs/pdf.min.js）。请改用 txt 或直接粘贴文字。", "bad"); };
    document.head.appendChild(sc);
    return;
  }
  const reader = new FileReader();
  reader.onload = function () {
    const buf = reader.result;
    try { pdfjsLib.GlobalWorkerOptions.workerSrc = "pdfjs/pdf.worker.min.js"; } catch (e) {}
    Promise.resolve(pdfjsLib.getDocument({ data: buf }).promise).then(function (pdf) {
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) pages.push(i);
      let out = "";
      let chain = Promise.resolve();
      pages.forEach(function (i) {
        chain = chain.then(function () {
          return pdf.getPage(i).then(function (pg) { return pg.getTextContent(); })
            .then(function (tc) {
              out += tc.items.map(function (it) { return it.str; }).join(" ") + "\n\n";
              adminLog("　已读取第 " + i + "/" + pdf.numPages + " 页");
            });
        });
      });
      return chain.then(function () {
        const text = out.replace(/[ \t]+/g, " ").trim();
        const letters = (text.match(/[A-Za-z]/g) || []).length;
        if (letters < 30) {
          adminLog("⚠️ 这个 PDF 没有文字层（是扫描图片），请改用 txt 或直接粘贴文字。", "warn");
          return;
        }
        $("#adminText").value = text;
        ADMIN.text = text;
        if (!$("#adminTitle").value) {
          const nm = file.name.replace(/\.pdf$/i, "");
          $("#adminTitle").value = nm;
          ADMIN.title = nm;
        }
        adminLog("✅ PDF 读取完成：" + text.length + " 个字符。", "ok");
      });
    }).catch(function (e) {
      adminLog("❌ PDF 读取失败：" + esc(String(e && e.message || e)), "bad");
    });
  };
  reader.readAsArrayBuffer(file);
}

/* 刷新后把 IndexedDB 里的图片/音频重新挂回当前课程 */
function restoreMedia(saved) {
  if (!saved || !saved.assets) return Promise.resolve(false);
  const imgs = saved.assets.imgs || [];
  const auds = saved.assets.auds || [];
  if (!imgs.length && !auds.length) return Promise.resolve(false);
  const job = function (list, i, acc) {
    if (i >= list.length) return Promise.resolve(acc);
    const it = list[i];
    return dbGet(it.key).then(function (blob) {
      if (blob) acc.push({ name: it.name, size: it.size, blob: blob, url: URL.createObjectURL(blob), saved: true, key: it.key });
      return job(list, i + 1, acc);
    });
  };
  return Promise.all([job(imgs, 0, []), job(auds, 0, [])]).then(function (r) {
    if (!S.custom) return false;
    /* applyMediaToModel 会重建 tracks（并重新跑时间轴对齐），
       所以这里只补"按顺序切句"那部分：时间轴对齐的 src 已经在里面了。 */
    applyMediaToModel(S.custom, r[0], r[1]);
    const la = (saved && saved.lineAudio) || {};
    const keys = Object.keys(la);
    if (keys.length && r[1].length && S.custom.lineAudio) {
      const byOrder = {};
      r[1].forEach(function (it, i) { byOrder[i] = it.url; });
      keys.forEach(function (k) {
        const seg = la[k];
        if (!seg) return;
        /* 已经由时间轴/单词音频绑好的，保留不动 */
        if (S.custom.lineAudio[k] && S.custom.lineAudio[k].src) return;
        const idx = typeof seg.track === "number" && seg.track >= 0 ? seg.track : 0;
        const url = byOrder[idx] || byOrder[0];
        if (!url) return;
        S.custom.lineAudio[k] = { src: url, start: seg.start, end: seg.end, track: idx };
      });
    }
    return true;
  });
}

/* ================= 单词消消乐（Word Match Blast） =================
   两种玩法（可融合切换）：
   ① 配对消消 —— 词表拆成英文卡 + 中文卡，点两张配对，配对成功即消除。
   ② 短语大炮 —— 把短语拆成单词块，用大炮把正确的单词块依次打回托盘，
                   拼出完整短语（更刺激，也练短语搭配）。
   难度：简单（正面朝上、无限时、无生命）/ 普通（背面朝上、3 命）/ 困难（限时更短、3 命、卡片轻微漂浮）
   发音：点英文卡即朗读该单词。 */
const K_GAME = "eclass.game.v1";
const GAME_DIFF = {
  /* maxOpen = 最多能同时翻开几张；达到上限就判定"里面有没有一对"，有就消，没有就全盖回去 */
  easy:   { key: "easy",   label: "简单", pairs: 6, flip: false, time: 0,  lives: 0, drift: false,
            maxOpen: 2, tip: "卡片正面朝上，不限时间，点两张配对。" },
  normal: { key: "normal", label: "普通", pairs: 6, flip: true,  time: 0,  lives: 3, drift: false,
            maxOpen: 3, tip: "6 对共 12 张卡，背面朝上，不限时间。最多同时翻开 3 张，其中有 2 张配成一对就消除。" },
  hard:   { key: "hard",   label: "困难", pairs: 9, flip: true,  time: 0,  lives: 3, drift: true,
            maxOpen: 3, tip: "9 对共 18 张卡，会轻微漂移，不限时间。最多同时翻开 3 张，其中有 2 张配成一对就消除。" }
};
/* 短语大炮的难度：rounds = 要拼几个短语 */
const PHRASE_DIFF = {
  easy:   { key: "easy",   label: "简单", rounds: 4, lives: 0, time: 0,  drift: false, tip: "4 个短语，每个拆成单词块，用大炮按顺序打回托盘。" },
  normal: { key: "normal", label: "普通", rounds: 6, lives: 3, time: 0,  drift: false, tip: "6 个短语，打错 3 次要重来。" },
  hard:   { key: "hard",   label: "困难", rounds: 8, lives: 2, time: 120, drift: true,  tip: "8 个短语，120 秒限时，只允许错 2 次。" }
};
/* 拼写工坊的难度：words = 本局拼几个单词 */
const SPELL_DIFF = {
  easy:   { words: 6,  time: 0,  lives: 5, label: "轻松", tip: "6 个单词，慢慢拼" },
  normal: { words: 8,  time: 90, lives: 3, label: "标准", tip: "8 个单词，90 秒" },
  hard:   { words: 10, time: 60, lives: 2, label: "挑战", tip: "10 个单词，60 秒" }
};
/* 词性分拣的难度：qs = 本局分几个词 */
const POS_DIFF = {
  easy:   { qs: 8,  time: 0,  lives: 5, label: "轻松", tip: "8 个词，慢慢分" },
  normal: { qs: 12, time: 75, lives: 3, label: "标准", tip: "12 个词，75 秒" },
  hard:   { qs: 16, time: 50, lives: 2, label: "挑战", tip: "16 个词，50 秒" }
};
/* 语法修理工的难度：qs = 本局做几道题 */
const GRAM_DIFF = {
  easy:   { qs: 6,  time: 0,   lives: 5, label: "轻松", tip: "6 道题，慢慢想" },
  normal: { qs: 10, time: 100, lives: 3, label: "标准", tip: "10 道题，100 秒" },
  hard:   { qs: 14, time: 70,  lives: 2, label: "挑战", tip: "14 道题，70 秒" }
};
/* 句子拼装的难度：qs = 本局拼几个句子 */
const BUILD_DIFF = {
  easy:   { qs: 4, time: 0,   lives: 5, label: "轻松", tip: "4 个句子，慢慢拼" },
  normal: { qs: 6, time: 120, lives: 3, label: "标准", tip: "6 个句子，120 秒" },
  hard:   { qs: 8, time: 90,  lives: 2, label: "挑战", tip: "8 个句子，90 秒" }
};
/* 底图池：消除卡片后露出完整动物图。每次开局随机换一张。 */
const GAME_BG = [];
(function () {
  for (let i = 1; i <= 16; i++) GAME_BG.push("scenes/animal/animal" + (i < 10 ? "0" + i : i) + ".jpg");
})();
const GAME = {
  mode: "match",  /* match = 配对消消 / phrase = 短语大炮 */
  bg: "",        /* 本局用的底图 */
  bgOff: 0,      /* 底图池轮换指针，避免连续重复 */
  diff: "normal",
  cards: [],
  picked: [],
  lock: false,
  running: false,
  score: 0,
  combo: 0,
  bestCombo: 0,
  lives: 0,
  timeLeft: 0,
  total: 0,
  timer: null,
  startedAt: 0,
  sound: true,
  music: false,
  lastMatchAt: 0,
  /* ---- 短语大炮专属 ---- */
  ph: null,          /* { rounds:[{phrase, words, zh}], idx, slots, tray, done, miss } */
  phReady: false     /* 短语局是否已准备好（等孩子点开始） */
};

/* 取当前单元的词：优先用有中文释义的词条，生词本里的释义也并进来 */
function gameWordPoolAll() {
  const m = currentModel();
  const out = [];
  const seen = {};
  const push = function (en, zh) {
    const e = String(en || "").trim(), z = String(zh || "").trim();
    if (!e || !z) return;
    if (seen[e.toLowerCase()]) return;
    if (e.length > 22 || z.length > 18) return;
    seen[e.toLowerCase()] = 1;
    out.push({ en: e, zh: z });
  };
  ((m && m.words) || []).forEach(function (w) { push(w.en, w.zh); });
  ((m && m.unknowns) || []).forEach(function (u) {
    const it = (SRS && SRS.items) ? SRS.items[u.en] : null;
    if (it && it.zh) push(u.en, it.zh);
  });
  if (SRS && SRS.items) {
    Object.keys(SRS.items).forEach(function (k) { push(k, SRS.items[k].zh); });
  }
  return out;
}

/* 短语大炮的词块池：短语按单词拆开，2~3 个词的最佳（块太大点不准，太小没挑战） */
/* ==================== 分组闯关：三组 + 错词递进 ==================== */
const K_LVL = "eclass.level.v1";
function lvlKeyOf(it) { return String((it && it.en) || "").toLowerCase().trim(); }
function lvlAll() { return loadJSON(K_LVL, {}); }
function lvlUnitId() { const m = currentModel(); return (m && m.id) ? m.id : (S.custom ? "custom" : "unit3"); }
function lvlGet() {
  const all = lvlAll(), k = lvlUnitId();
  if (!all[k] || typeof all[k].idx !== "number") all[k] = { idx: 1, carry: [], done: 0 };
  return all[k];
}
function lvlPut(st) { const all = lvlAll(); all[lvlUnitId()] = st; saveJSON(K_LVL, all); }
/* 固定 3 组：每组 = ceil(总数/3)，只保底 8（上限不设，词多时一组就多），
   这样词多的单元也能 3 组学完；词少的单元也不会出现 1~2 个词一组。词组同样套用。 */
function lvlGroupSize(n) { return Math.max(8, Math.ceil(n / 3)); }
function lvlBaseOf(kind) {
  const m = currentModel();
  return (kind === "phrase") ? gamePhrasePoolAll()
       : ((m.words || []).filter(function (w) { return w.en && w.zh; }));
}
function lvlGroupCount(kind) {
  const n = lvlBaseOf(kind).length;
  return Math.max(1, Math.ceil(n / lvlGroupSize(n)));
}
/* 需要一个"只含当前组单词"的模型副本，供综合测验按组出题 */
function lvlGroupModel(kind) {
  const m = currentModel();
  const b = lvlBuild(kind || "word", true);
  const copy = Object.assign({}, m);
  copy.words = (b.list || []).filter(function (w) { return w.en && w.zh; });
  return { model: copy, info: b };
}
function lvlBuild(kind, forPlay) {
  const base = lvlBaseOf(kind);
  const n = base.length, size = lvlGroupSize(n);
  const groups = Math.max(1, Math.ceil(n / size));
  const st = lvlGet();
  const inBase = (st.idx <= groups) ? base.slice((st.idx - 1) * size, st.idx * size) : [];
  const carrySet = {}; (st.carry || []).forEach(function (k) { carrySet[k] = 1; });
  const carry = base.filter(function (x) { return carrySet[lvlKeyOf(x)]; });
  const out = [], seen = {};
  inBase.concat(carry).forEach(function (x) {
    const k = lvlKeyOf(x);
    if (k && !seen[k]) { seen[k] = 1; out.push(x); }
  });
  const result = { list: out, idx: st.idx, groups: groups, carryN: carry.length, allN: n, done: !!st.done, size: size };
  /* 取词开局兜底：本组为空（整轮过完 / idx 越界）就自动回到第 1 组继续，不需要手动重置 */
  if (forPlay && out.length < 2) {
    lvlReset();
    const first = base.slice(0, Math.max(2, size));
    return { list: (first.length >= 2 ? first : base), idx: 1, groups: groups,
             carryN: 0, allN: n, done: false, restarted: true, size: size };
  }
  return result;
}
function lvlMark(item) {
  if (!GAME.roundWrong) GAME.roundWrong = {};
  const k = lvlKeyOf(item);
  if (k) GAME.roundWrong[k] = String(item.en || "");
}
function lvlFinishRound(win) {
  if (!win) return;
  const st = lvlGet();
  st.carry = Object.keys(GAME.roundWrong || {});
  st.idx = st.idx + 1;
  const kind = (GAME.mode === "phrase") ? "phrase" : "word";
  if (st.idx > lvlGroupCount(kind) && st.carry.length === 0) st.done = 1;  /* 过完所有组且无错词 = 完成一轮 */
  lvlPut(st);
  GAME.roundWrong = {};
}
function lvlReset() { const all = lvlAll(); all[lvlUnitId()] = { idx: 1, carry: [], done: 0 }; saveJSON(K_LVL, all); }
/* 供四个玩法取词：当前组的单词 / 短语 */
function gameWordPool() { const b = lvlBuild("word", true); return b.list.map(function (w) { return { en: w.en, zh: w.zh, pos: w.pos || "" }; }); }
function gamePhrasePool() { const b = lvlBuild("phrase", true); return b.list; }

function gamePhrasePoolAll() {
  const m = currentModel();
  const out = [];
  const seen = {};
  ((m && m.phrases) || []).forEach(function (p) {
    const en = String(p.en || "").trim(), zh = String(p.zh || "").trim();
    if (!en || !zh) return;
    if (seen[en.toLowerCase()]) return;
    /* 只保留"词组型"短语：2~4 个英文词，且每个词都是纯字母，方便拆块 */
    const ws = en.split(/\s+/);
    if (ws.length < 2 || ws.length > 4) return;
    if (!ws.every(function (w) { return /^[A-Za-z'-]+$/.test(w); })) return;
    seen[en.toLowerCase()] = 1;
    out.push({ en: en, words: ws, zh: zh });
  });
  return out;
}

/* ==================== 拼写工坊 / 词性分拣：题库（纯函数，可用 vm 在 Node 里测） ==================== */
/* 词性中文名：posPool 只收这里列出的词性，其他（如 "int."）一律丢弃 */
const POS_LABELS = { "n.": "名词", "v.": "动词", "adj.": "形容词", "adv.": "副词",
                     "pron.": "代词", "prep.": "介词", "num.": "数词",
                     "conj.": "连词", "art.": "冠词", "modal": "情态动词" };

/* 拼写题库：只取能逐字母拼的单词（纯字母、3~12 个字母） */
function spellPool(model) {
  const out = [], seen = {};
  ((model && model.words) || []).forEach(function (w) {
    const en = String((w && w.en) || "").trim();
    const zh = String((w && w.zh) || "").trim();
    if (!en || !zh) return;
    if (!/^[A-Za-z]+$/.test(en)) return;
    if (en.length < 3 || en.length > 12) return;
    const k = en.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    out.push({ en: en, zh: zh, pos: (w && w.pos) || "", audio: (w && w.audio) || null });
  });
  return out;
}

/* 词性题库：按 pos 分桶，最多的 4 个桶作为篮子；items 只保留能落进篮子的词 */
function posPool(model) {
  const items = [], seen = {};
  const counts = {}, order = {};
  let orderSeq = 0;
  ((model && model.words) || []).forEach(function (w) {
    const en = String((w && w.en) || "").trim();
    const zh = String((w && w.zh) || "").trim();
    const pos = String((w && w.pos) || "").trim();
    if (!en || !zh || !POS_LABELS[pos]) return;
    const k = en.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    if (counts[pos] === undefined) { counts[pos] = 0; order[pos] = orderSeq++; }
    counts[pos]++;
    items.push({ en: en, zh: zh, pos: pos, label: POS_LABELS[pos] });
  });
  const buckets = Object.keys(counts).map(function (p) {
    return { pos: p, label: POS_LABELS[p], count: counts[p] };
  }).sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    return order[a.pos] - order[b.pos];
  }).slice(0, 4);
  const keep = {};
  buckets.forEach(function (b) { keep[b.pos] = 1; });
  return {
    items: items.filter(function (it) { return !!keep[it.pos]; }),
    buckets: buckets
  };
}

/* 语法题库：语法选择题 + 选词填空 混合，打上 kind 标记 */
function grammarPool(model, n) {
  const want = Math.max(1, Math.floor(n || 10));
  const out = [], seen = {};
  const add = function (q) {
    if (!q || !q.prompt) return;
    if (!q.options || !q.options.length) return;
    if (typeof q.answer !== "number" || q.answer < 0 || q.answer >= q.options.length) return;
    const k = String(q.prompt).replace(/\s+/g, " ").trim().toLowerCase();
    if (!k || seen[k]) return;
    seen[k] = 1;
    let exp = q.explain || "";
    if (q.reveal) exp = exp ? exp + "\n" + q.reveal : q.reveal;
    out.push({
      kind: q.kind === "cloze" ? "cloze" : "grammar",
      prompt: q.prompt,
      sub: q.sub || "",
      options: q.options.slice(),
      answer: q.answer,
      explain: exp
    });
  };
  /* 两边各多取一点，去重之后仍然够数 */
  if (model && model.grammarQs && model.grammarQs.length) genGrammar(model, want * 2).forEach(add);
  if (model && (model.sentencePool || model.sentences) && (model.sentencePool || model.sentences).length) {
    genCloze(model, want * 2).forEach(add);
  }
  return shuffle(out).slice(0, want);
}

/* 句式题库：4~9 个词的完整句（tokens 保持正确语序，游戏里再打乱） */
function buildPool(model) {
  const src = (model && (model.reorderSents || model.sentencePool || model.sentences)) || [];
  const out = [], seen = {};
  src.forEach(function (s) {
    const raw = String(s || "").trim();
    if (!raw) return;
    const sent = raw.replace(/\s+/g, " ");
    /* 只保留单句：句末标点后面还有内容的是两句粘在一起（"We help each other. We share things."），
       拼装时会让孩子莫名其妙多出一截，直接跳过。 */
    if (/[.!?]\s+\S/.test(sent)) return;
    const k = sent.toLowerCase();
    if (seen[k]) return;
    const tokens = wordTokens(sent);
    if (tokens.length < 4 || tokens.length > 9) return;
    /* wordTokens 会丢掉数字、符号这类 token（"30 July" 里的 30），
       这样拼出来的句子会缺词、判定却照样算对。两边对不上就不要这句。 */
    const bare = sent.replace(/[.,!?;:]+/g, " ").replace(/\s+/g, " ").trim();
    if (tokens.join(" ") !== bare) return;
    seen[k] = 1;
    const zh = (model.zhMap && (model.zhMap[raw] || model.zhMap[sent])) || "";
    out.push({ sentence: sent, zh: String(zh || ""), tokens: tokens });
  });
  return out;
}

/* 每次开局换一张底图：顺序轮换 + 小幅随机，保证不连续重复 */
function gameNextBg() {
  if (!GAME_BG.length) return "";
  GAME.bgOff = (GAME.bgOff + 1 + Math.floor(Math.random() * 3)) % GAME_BG.length;
  return GAME_BG[GAME.bgOff];
}

/* 生成 2N 张卡并打乱 */
function gameBuildCards(diff) {
  const cfg = GAME_DIFF[diff];
  const pool = gameWordPool();
  if (pool.length < 2) return null;
  /* 优先挑有例句/核心词，让配对有内容价值 */
  let pick = sample(pool, Math.min(cfg.pairs, pool.length));
  GAME.diff = diff;
  GAME.total = pick.length;
  const cards = [];
  pick.forEach(function (w, i) {
    cards.push({ id: "e" + i, pair: i, side: "en", text: w.en, zh: w.zh, open: !cfg.flip, gone: false });
    cards.push({ id: "z" + i, pair: i, side: "zh", text: w.zh, zh: w.zh, en: w.en, open: !cfg.flip, gone: false });
  });
  /* 槽位 = 底图切片位置。先按填充顺序编号，再整体打乱到棋盘上 */
  cards.forEach(function (c, i) { c.slot = i; });
  GAME.cards = shuffle(cards);
  return GAME.cards;
}

/* ---------- 音效：全部用 WebAudio 合成，不依赖音频文件 ---------- */
function gameBeep(freqs, dur, type, vol) {
  if (!GAME.sound) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    gameBeep.ctx = gameBeep.ctx || new AC();
    const ctx = gameBeep.ctx;
    if (ctx.state === "suspended") ctx.resume();
    freqs.forEach(function (f, i) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || "sine";
      const t0 = ctx.currentTime + i * (dur * 0.7);
      o.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.14, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    });
  } catch (e) { }
}
const gameSfx = {
  pick: function () { gameBeep([660], 0.09, "sine", 0.1); },
  good: function () { gameBeep([784, 1046], 0.13, "sine", 0.15); },
  bad: function () { gameBeep([220, 165], 0.16, "sawtooth", 0.11); },
  combo: function () { gameBeep([880, 1174, 1568], 0.11, "triangle", 0.13); },
  win: function () { gameBeep([523, 659, 784, 1046, 1318], 0.16, "sine", 0.16); },
  lose: function () { gameBeep([392, 330, 262], 0.22, "sine", 0.13); },
  tick: function () { gameBeep([880], 0.06, "square", 0.06); }
};

/* ---- 怪兽音效：频率滑音的通用发声 ---- */
function gameRamp(f0, f1, dur, type, vol) {
  if (!GAME.sound) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    gameBeep.ctx = gameBeep.ctx || new AC();
    const ctx = gameBeep.ctx;
    if (ctx.state === "suspended") ctx.resume();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || "sine";
    const t0 = ctx.currentTime;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.14, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(ctx.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  } catch (e) {}
}
/* 怪兽被打爆：低沉嚎叫（两声下滑） */
gameSfx.monsterDie = function () {
  gameRamp(360, 70, 0.5, "sawtooth", 0.18);
  setTimeout(function () { gameRamp(200, 55, 0.32, "square", 0.12); }, 130);
};
/* 点错：怪兽得意的坏笑（上扬的短促音阶） */
gameSfx.taunt = function () {
  [0, 130, 260, 400].forEach(function (d, i) {
    setTimeout(function () { gameBeep([i % 2 ? 300 : 440], 0.1, "square", 0.12); }, d);
  });
};
/* 炮弹爆炸 */
gameSfx.boom = function () { gameRamp(150, 40, 0.3, "triangle", 0.2); };

/* ---- 怪兽形象：6 只小怪（内联 SVG，离线可用，图标很小不挡单词）---- */
function monSpriteSvg(i) {
  const P = [["#8b5cf6", "#c4b5fd", "#3b0764"], ["#ef4444", "#fca5a5", "#7f1d1d"],
             ["#22c55e", "#86efac", "#14532d"], ["#f59e0b", "#fcd34d", "#78350f"],
             ["#06b6d4", "#67e8f9", "#164e63"], ["#ec4899", "#f9a8d4", "#831843"]];
  const c = P[i % P.length];
  const horn = (i % 3 === 0) ? "" :
    '<path d="M18 20 l-5 -10 l10 4 z" fill="' + c[1] + '"/><path d="M46 20 l5 -10 l-10 4 z" fill="' + c[1] + '"/>';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' + horn +
    '<ellipse cx="32" cy="40" rx="22" ry="19" fill="' + c[0] + '"/>' +
    '<ellipse cx="32" cy="45" rx="15" ry="11" fill="' + c[1] + '" opacity=".55"/>' +
    '<circle cx="24" cy="33" r="6.5" fill="#fff"/><circle cx="40" cy="33" r="6.5" fill="#fff"/>' +
    '<circle cx="25" cy="34" r="3" fill="' + c[2] + '"/><circle cx="41" cy="34" r="3" fill="' + c[2] + '"/>' +
    '<path d="M22 46 q10 8 20 0" stroke="' + c[2] + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
    '<path d="M26 46 l0 6 M31 48 l0 6 M36 48 l0 6 M41 46 l0 6" stroke="#fff" stroke-width="2"/>' +
    '<ellipse cx="15" cy="55" rx="6" ry="4" fill="' + c[0] + '"/><ellipse cx="49" cy="55" rx="6" ry="4" fill="' + c[0] + '"/>' +
    '</svg>';
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
const MON_SPRITES = [0, 1, 2, 3, 4, 5].map(monSpriteSvg);

function gameBest() {
  const g = loadJSON(K_GAME, null);
  return (g && g.best) ? g.best : {};
}
function gameSaveBest(diff, lost) {
  const g = loadJSON(K_GAME, null) || {};
  g.best = g.best || {};
  const b = g.best[diff] || { score: 0, time: 0, plays: 0 };
  b.plays = (b.plays || 0) + 1;
  if (!lost && (!b.time || lost.time < b.time)) b.time = lost.time;
  if (lost.score > (b.score || 0)) b.score = lost.score;
  g.best[diff] = b;
  saveJSON(K_GAME, g);
  return b;
}

/* ---------- 计时 ---------- */
/* 当前模式的难度配置 */
function gameCfg() {
  if (GAME.mode === "monster") return MON_DIFF[GAME.diff] || MON_DIFF.normal;
  if (GAME.mode === "escape") return ESC_DIFF[GAME.diff] || ESC_DIFF.normal;
  if (GAME.mode === "spell") return SPELL_DIFF[GAME.diff] || SPELL_DIFF.normal;
  if (GAME.mode === "pos") return POS_DIFF[GAME.diff] || POS_DIFF.normal;
  if (GAME.mode === "grammar") return GRAM_DIFF[GAME.diff] || GRAM_DIFF.normal;
  if (GAME.mode === "build") return BUILD_DIFF[GAME.diff] || BUILD_DIFF.normal;
  if (GAME.mode === "lian") return LIAN_DIFF[GAME.diff] || LIAN_DIFF.normal;
  return GAME.mode === "phrase" ? (PHRASE_DIFF[GAME.diff] || PHRASE_DIFF.normal)
                                : (GAME_DIFF[GAME.diff] || GAME_DIFF.normal);
}
function gameStopTimer() {
  if (GAME.timer) { clearInterval(GAME.timer); GAME.timer = null; }
}
function gameStartTimer() {
  gameStopTimer();
  if (!gameCfg().time) return;
  const t0 = Date.now();
  const base = GAME.timeLeft;
  GAME.timer = setInterval(function () {
    GAME.timeLeft = Math.max(0, base - Math.floor((Date.now() - t0) / 1000));
    const el = $("#gTime");
    if (el) {
      el.textContent = GAME.timeLeft + " 秒";
      el.classList.toggle("urgent", GAME.timeLeft <= 10);
    }
    if (GAME.timeLeft <= 5 && GAME.timeLeft > 0) gameSfx.tick();
    if (GAME.timeLeft <= 0) {
      gameStopTimer();
      if (GAME.mode === "monster") monsterFinish(false);
      else if (GAME.mode === "escape") escapeFinish(false);
      else if (GAME.mode === "spell") spellFinish(false);
      else if (GAME.mode === "pos") posFinish(false);
      else if (GAME.mode === "grammar") grammarFinish(false);
      else if (GAME.mode === "build") buildFinish(false);
      else if (GAME.mode === "lian") lianFinish(false);
      else gameOver(false);
    }
  }, 250);
}

/* ---------- 面板渲染 ---------- */
function renderGameTab() {
  const view = $("#view");
  const isPhrase = GAME.mode === "phrase";
  const isMonster = GAME.mode === "monster";
  const isEscape = GAME.mode === "escape";
  const isSpell = GAME.mode === "spell";
  const isPos = GAME.mode === "pos";
  const isGrammar = GAME.mode === "grammar";
  const isBuild = GAME.mode === "build";
  const isLian = GAME.mode === "lian";
  const DIFFSET = isEscape ? ESC_DIFF : (isMonster ? MON_DIFF : (isPhrase ? PHRASE_DIFF :
                   (isSpell ? SPELL_DIFF : (isPos ? POS_DIFF : (isGrammar ? GRAM_DIFF :
                   (isBuild ? BUILD_DIFF : (isLian ? LIAN_DIFF : GAME_DIFF)))))));
  const diff = DIFFSET[GAME.diff] || DIFFSET.normal;
  const best = gameBest()[GAME.mode + ":" + GAME.diff];
  loadMon();
  const pet = monPet(), petNext = monPetNext();
  let h = '<div class="tab-head card"><div class="tab-title">🎮 单词游戏乐园</div>';
  h += '<div class="hint">九种玩法都练本课内容：配对消消练英汉对应，连连看练词义配对，短语大炮练短语搭配，消灭怪兽练快速认词，听力密室练听音辨词，拼写工坊练逐字母拼写，词性分拣练词性判断，语法修理工练语法选择，句子拼装练语序。答对赚金币、喂宠物、解锁成就。</div></div>';

  /* 分组闯关进度条 */
  const lv = lvlBuild(isPhrase ? "phrase" : "word");
  h += '<div class="card gm-lvl"><span class="gm-lvl-t">🎯 第 ' + Math.min(lv.idx, lv.groups) + ' 组' +
       ' / 共 ' + lv.groups + ' 组 · 本组 ' + lv.list.length + ' 个' +
       (lv.carryN ? '（含复习错词 ' + lv.carryN + '）' : '') +
       (lv.idx > lv.groups ? ' · 一轮已过，下一局自动回来' : '') +
       '</span><button class="btn btn-ghost btn-sm" id="gmLvlReset">↺ 重新从第 1 组</button></div>';
  if (!lv.list.length) h += '<div class="card gm-lvl-done">🎉 本单元这一轮已练完，下一局会自动从第 1 组继续（无需手动重置）。</div>';

  /* 金币 · 宠物 · 成就 面板 */
  h += '<div class="card mon-panel">';
  h += '<div class="mon-pet"><span class="mon-pet-ico">' + pet.icon + '</span>' +
       '<div class="mon-pet-meta"><b>' + esc(pet.name) + '</b>' +
       '<span class="mon-pet-exp">经验 ' + MON.exp + (petNext ? ' / ' + petNext.need : '（满级）') + '</span></div></div>';
  h += '<div class="mon-wallet"><span title="金币">🪙 ' + MON.coins + '</span>' +
       '<span title="累计击落">🏹 ' + MON.kills + '</span>' +
       '<span title="最高连击">🔥 ' + MON.bestCombo + '</span></div>';
  h += '</div>';
  h += '<div class="card mon-ach"><div class="mon-ach-t">🏅 成就</div><div class="mon-ach-row">';
  ACH_DEFS.forEach(function (a) {
    const got = !!MON.ach[a.id];
    h += '<span class="mon-badge' + (got ? ' got' : '') + '" title="' + esc(a.name + "：" + a.desc) + '">' + a.icon + '</span>';
  });
  h += '</div></div>';
  /* 错题魔王殿 */
  const mw = monWrongList();
  if (mw.length) {
    h += '<div class="card mon-wrong"><div class="mon-wrong-t">👹 错题魔王殿 <span class="badge">' + mw.length + ' 词</span>' +
         '<button class="btn btn-ghost btn-sm" id="monWrongToggle">查看 / 清空</button></div>';
    h += '<div class="mon-wrong-line">被点错的词会优先再出现：' +
         mw.slice(0, 8).map(function (w) { return esc(w.en) + '×' + w.count; }).join('、') +
         (mw.length > 8 ? ' …' : '') + '</div>';
    h += '<div class="mon-wrong-detail hidden" id="monWrongDetail">' +
         mw.map(function (w) { return '<div class="mon-wrong-item"><b>' + esc(w.en) + '</b> ' + esc(w.zh) + ' <span>×' + w.count + '</span></div>'; }).join('') +
         '<button class="btn btn-ghost btn-sm" id="monWrongClear">🗑 全部清空（说明都掌握了）</button></div>';
    h += '</div>';
  }

  /* 玩法选择 */
  h += '<div class="card gm-setup" id="gmSetup">';
  h += '<div class="gm-modes gm-modes-4">';
  [{ k: "match", b: "🧩 配对消消", s: "英文卡 + 中文卡，点两张配一对" },
   { k: "phrase", b: "💥 短语大炮", s: "把单词块打回托盘，拼出短语" },
   { k: "monster", b: "👾 消灭怪兽", s: "看着中文，点掉对应的英文泡泡" },
   { k: "escape", b: "🚪 听力密室", s: "听英文，点开写着它的那扇门" },
   { k: "spell", b: "🔤 拼写工坊", s: "听音看义，把单词一个字母一个字母拼出来" },
   { k: "pos",   b: "🧺 词性分拣", s: "名词？动词？形容词？把单词丢进正确的篮子" },
   { k: "grammar", b: "🔧 语法修理工", s: "选出正确的语法形式，把句子修好" },
   { k: "build",   b: "🧱 句子拼装", s: "听句子，把打乱的单词排回正确顺序" },
   { k: "lian",    b: "🔗 连连看", s: "点一个词，再点它的释义，连线全部配对" }].forEach(function (mo) {
    h += '<button class="gm-mode' + (GAME.mode === mo.k ? " on" : "") + '" data-mode="' + mo.k + '">' +
         '<b>' + mo.b + '</b><span>' + mo.s + '</span></button>';
  });
  h += '</div>';
  h += '<div class="gm-diffs">';
  ["easy", "normal", "hard"].forEach(function (k) {
    const c = DIFFSET[k];
    let sub;
    if (isEscape) sub = c.rooms + " 间密室" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isMonster) sub = c.total + " 只" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isPhrase) sub = c.rounds + " 个短语" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isSpell) sub = c.words + " 个单词" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isPos) sub = c.qs + " 个词" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isGrammar) sub = c.qs + " 道题" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isBuild) sub = c.qs + " 个句子" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else if (isLian) sub = c.pairs + " 对连线" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    else sub = c.pairs * 2 + " 张卡" + (c.time ? " · " + c.time + "秒" : " · 不限时");
    h += '<button class="gm-diff' + (k === GAME.diff ? " on" : "") + '" data-diff="' + k + '">' +
         '<b>' + c.label + '</b><span>' + sub + '</span></button>';
  });
  h += '</div>';
  if (isMonster) {
    const D = S.monDir || "mix";
    h += '<div class="gm-mdir"><span class="gm-mdir-t">出题方向</span>' +
         [["zh2en", "中 → 英"], ["en2zh", "英 → 中"], ["mix", "混合"]].map(function (x) {
           return '<button class="gm-mdir-btn' + (D === x[0] ? " on" : "") + '" data-mdir="' + x[0] + '">' + x[1] + '</button>';
         }).join("") + '</div>';
  }
  h += '<div class="gm-tip">' + esc(diff.tip) + '</div>';
  if (best && best.plays) {
    h += '<div class="gm-best">🏆 最好成绩：' + (best.score || 0) + ' 分' +
         (best.time ? " · 最快 " + fmtTime(best.time) : "") + ' · 已玩 ' + best.plays + ' 局</div>';
  }
  h += '<div class="gm-actions"><button class="btn btn-primary btn-lg" id="gmStart">▶ 开始游戏</button></div>';
  h += '</div>';

  h += '<div class="card gm-board-wrap hidden" id="gmBoardWrap">';
  h += '<div class="gm-hud">' +
       '<div class="gm-stat"><span>得分</span><b id="gScore">0</b></div>' +
       '<div class="gm-stat"><span>剩余</span><b id="gLeft">0</b></div>' +
       '<div class="gm-stat hidden" id="gTimeBox"><span>时间</span><b id="gTime">0 秒</b></div>' +
       '<div class="gm-stat hidden" id="gLifeBox"><span>生命</span><b id="gLife">❤❤❤</b></div>' +
       '<div class="gm-stat gm-combo hidden" id="gComboBox"><span>连击</span><b id="gCombo">0</b></div>' +
       '</div>';
  /* 短语大炮：先显示本局目标，再开炮 */
  h += '<div class="gm-ph-head hidden" id="gmPhHead"></div>';
  /* 舞台：炮台 + 单词块 */
  h += '<div class="gm-stage" id="gmStage">' +
       '<div class="cannon-layer" id="gmLayer" aria-hidden="true"></div>' +
       '<div class="cannon-wrap" id="gmCannon" aria-hidden="true"><div class="cannon"><div class="cannon-barrel" id="gmBarrel"></div><div class="cannon-wheel" id="gmWheel"></div></div></div>' +
       '<div class="gm-board" id="gmBoard"></div>' +
       '</div>';
  /* 收集托盘：打中的单词块落到这里，拼成完整短语 */
  h += '<div class="gm-tray hidden" id="gmTray"></div>';
  h += '<div class="gm-banner hidden" id="gmBanner"></div>';
  h += '<div class="gm-ctrl">' +
       '<button class="btn btn-ghost btn-sm" id="gmShuffle">🔀 重排</button>' +
       '<button class="btn btn-ghost btn-sm" id="gmSound">🔊 音效开</button>' +
       '<button class="btn btn-ghost btn-sm" id="gmQuit">✖ 退出</button>' +
       '</div></div>';

  h += '<div class="gm-result hidden" id="gmResult"></div>';
  view.innerHTML = h;

  $all("[data-mode]", view).forEach(function (b) {
    b.onclick = function () {
      const m = b.getAttribute("data-mode");
      if (m === GAME.mode) return;
      GAME.mode = m;
      GAME.phReady = false;
      renderGameTab();
    };
  });
  $all("[data-diff]", view).forEach(function (b) {
    b.onclick = function () {
      GAME.diff = b.getAttribute("data-diff");
      GAME.phReady = false;
      renderGameTab();
    };
  });
  const mwt = $("#monWrongToggle");
  if (mwt) mwt.onclick = function () { const d = $("#monWrongDetail"); if (d) d.classList.toggle("hidden"); };
  const mwc = $("#monWrongClear");
  if (mwc) mwc.onclick = function () { monWrongClear(); monAch("allwrong"); renderGameTab(); };
  $all("[data-mdir]", view).forEach(function (b) {
    b.onclick = function () {
      S.monDir = b.getAttribute("data-mdir");
      saveJSON(K_SETTINGS, { rate: S.rate, autoSpeak: S.autoSpeak, voiceMode: S.voiceMode, unit: S.unit, monDir: S.monDir });
      renderGameTab();
    };
  });
  const lr = $("#gmLvlReset");
  if (lr) lr.onclick = function () { if (confirm("确定要从第 1 组重新开始本单元的闯关吗？")) { lvlReset(); renderGameTab(); } };
  $("#gmStart").onclick = function () { gameStart(); };
  $("#gmShuffle").onclick = function () { gameShuffle(); };
  $("#gmQuit").onclick = function () { gameQuit(); };
  const sb = $("#gmSound");
  sb.onclick = function () {
    GAME.sound = !GAME.sound;
    sb.textContent = GAME.sound ? "🔊 音效开" : "🔇 音效关";
    if (GAME.lian && !GAME.lian.finished) {
      if (GAME.sound && !GAME.lian.bgm) lianSound(true);
      else if (!GAME.sound && GAME.lian.bgm) lianSound(false);
    }
  };
  sb.textContent = GAME.sound ? "🔊 音效开" : "🔇 音效关";
}

function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60), r = s % 60;
  return m ? (m + " 分 " + r + " 秒") : (r + " 秒");
}

/* 渲染卡片池 */
/* 棋盘列数：按卡数和屏宽算，保证卡片是正方形且不溢出 */
function gameCols(n) {
  const w = (typeof window !== "undefined" ? window.innerWidth : 1024) || 1024;
  let cols = 4;
  if (w < 400) cols = 3;
  else if (w < 640) cols = 4;
  else cols = 5;
  if (n <= 12) cols = Math.min(cols, 4);
  return cols;
}

function gameRenderBoard() {
  const board = $("#gmBoard");
  if (!board) return;
  if (GAME.mode === "phrase") { gameRenderPhraseRound(false); return; }
  const n = GAME.cards.length;
  const cols = gameCols(n);
  const rows = Math.ceil(n / cols);
  board.style.setProperty("--cols", cols);
  board.style.setProperty("--rows", rows);
  const gapPx = (typeof window !== "undefined" ? window.innerWidth : 1024) > 420 ? 8 : 6;
  board.style.setProperty("--gapw", gapPx + "px");
  /* 底图作为棋盘背景，卡片盖在上面留出缝隙就像拼图块 */
  if (GAME.bg) {
    board.style.setProperty("--bg", 'url("' + GAME.bg + '")');
    board.classList.add("has-bg");
  } else {
    board.classList.remove("has-bg");
  }
  let h = "";
  GAME.cards.forEach(function (c, idx) {
    if (c.gone) { h += '<div class="gm-card gone" data-id="' + c.id + '"></div>'; return; }
    const cls = "gm-card " + (c.side === "zh" ? "zh" : "en") + (c.open ? " open" : "") +
                (GAME.picked.indexOf(c.id) >= 0 ? " sel" : "");
    h += '<button type="button" class="' + cls + '" data-id="' + c.id + '">' +
         '<span class="gm-face">' + (c.open ? esc(c.text) : "") + '</span></button>';
  });
  board.innerHTML = h;
  if (GAME_DIFF[GAME.diff] && GAME_DIFF[GAME.diff].drift) board.classList.add("drift");
  else board.classList.remove("drift");
  $all("[data-id]", board).forEach(function (b) {
    b.onclick = function () { gameTap(b.getAttribute("data-id")); };
  });
  gameHud();
}

function gameHud() {
  const isPhrase = GAME.mode === "phrase";
  let left;
  if (isPhrase) {
    left = GAME.ph ? GAME.ph.slots.filter(function (s) { return !s.shot; }).length : 0;
  } else {
    left = GAME.cards.filter(function (c) { return !c.gone; }).length;
  }
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = isPhrase ? (GAME.total - (GAME.ph ? GAME.ph.done : 0)) + " 个" : left + " 张";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!(gameCfg().lives);
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

/* ---------- 开局 ---------- */
function gameStart() {
  GAME.bg = gameNextBg();
  GAME.phReady = false;
  if (GAME.mode === "monster") { gameMonsterStart(); return; }
  if (GAME.mode === "escape") { gameEscapeStart(); return; }
  if (GAME.mode === "phrase") { gameStartPhrase(); return; }
  if (GAME.mode === "spell") { spellStart(); return; }
  if (GAME.mode === "pos") { posStart(); return; }
  if (GAME.mode === "grammar") { grammarStart(); return; }
  if (GAME.mode === "build") { buildStart(); return; }
  if (GAME.mode === "lian") { lianStart(); return; }
  const cfg = GAME_DIFF[GAME.diff];
  const cards = gameBuildCards(GAME.diff);
  if (!cards) {
    toast("词表里没有足够的词，先去管理页上传课文吧");
    return;
  }
  GAME.picked = [];
  GAME.lock = false;
  GAME.running = true;
  GAME.roundWrong = {};
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  gameRenderBoard();
  gameStartTimer();
}
/* 短语大炮 / 配对模式 的共用显隐 */
function gameShowChrome(isPhrase) {
  const head = $("#gmPhHead"), tray = $("#gmTray"), cannon = $("#gmCannon"), stage = $("#gmStage");
  if (head) head.classList.toggle("hidden", !isPhrase);
  if (tray) tray.classList.toggle("hidden", !isPhrase);
  if (cannon) cannon.classList.toggle("hidden", !isPhrase);
  if (stage) stage.classList.toggle("phrase", !!isPhrase);
}

/* ---------- 🔗 连连看：左词右义连线配对 ---------- */
const LIAN_DIFF = {
  easy:   { key: "easy",   label: "简单", pairs: 4, lives: 0, time: 0,
            tip: "4 对词义连线：点一个词，再点它的释义。慢慢想，不限时不扣命。" },
  normal: { key: "normal", label: "普通", pairs: 6, lives: 3, time: 0,
            tip: "6 对连线，连错一次扣一条命，共 3 条命。" },
  hard:   { key: "hard",   label: "困难", pairs: 8, lives: 2, time: 90,
            tip: "8 对连线，90 秒限时，只许连错 2 次。看准再连！" }
};

function lianCleanup() {
  if (GAME.lian && GAME.lian.bgm) { try { GAME.lian.bgm.pause(); } catch (e) {} }
  if (GAME.lian) GAME.lian.finished = true;
  GAME.lian = null;
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("lian");
    const p = $("#gmLian");
    if (p) p.remove();
  }
}

function lianStart() {
  const cfg = LIAN_DIFF[GAME.diff] || LIAN_DIFF.normal;
  const pool = gameWordPool();
  if (pool.length < 2) { toast("词汇太少，先去管理页上传课文吧"); return; }
  lianCleanup();
  const picks = sample(pool, Math.min(cfg.pairs, pool.length));
  const lefts = picks.slice();
  const rights = shuffle(picks.slice());
  if (rights.length > 1 && rights.every(function (w, i) { return w.en === picks[i].en; })) shuffle(rights);
  GAME.lian = { cfg: cfg, pairs: picks, sel: null, matched: 0, mistakes: 0,
                lock: false, finished: false, wrongs: 0 };
  GAME.score = 0; GAME.combo = 0; GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0; GAME.timeLeft = cfg.time || 0;
  GAME.total = picks.length;
  GAME.running = true; GAME.lock = false; GAME.roundWrong = {};
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), sh = $("#gmShuffle");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (sh) sh.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("lian");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="gm-lian" id="gmLian">' +
        '<div class="gm-lian-title">单词连连看</div>' +
        '<div class="gm-lian-tip">点一个<b>英文单词</b>，再点它对应的<b>中文释义</b>，连对就画一条线；全部连对就过关！</div>' +
        '<div class="gm-lian-cols" id="gmLianCols">' +
          '<svg class="gm-lian-svg" id="gmLianSvg" aria-hidden="true"></svg>' +
          '<div class="gm-lian-row" id="gmLianBoard"></div>' +
        '</div>' +
      '</div>');
  }
  /* 圆形玻璃球散落：按网格布点（避免重叠），再加随机抖动打乱整齐感 */
  const board = $("#gmLianBoard");
  const n = picks.length * 2;
  const cols = Math.min(4, Math.max(3, Math.ceil(Math.sqrt(n * 1.4))));
  const rows = Math.ceil(n / cols);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ r: r, c: c });
  shuffle(cells);
  const items = [];
  picks.forEach(function (w) { items.push({ side: "l", w: w, text: w.en }); });
  rights.forEach(function (w) { items.push({ side: "r", w: w, text: w.zh }); });
  items.forEach(function (it, i) {
    const cell = cells[i] || { r: 0, c: i };
    const x = (cell.c + 0.5) / cols * 100 + (Math.random() * 10 - 5);
    const y = (cell.r + 0.5) / rows * 100 + (Math.random() * 10 - 5);
    const b = document.createElement("button");
    b.type = "button"; b.className = "lian-item lian-" + it.side;
    b.textContent = it.text;
    b.style.left = Math.min(88, Math.max(8, x)) + "%";
    b.style.top = Math.min(86, Math.max(6, y)) + "%";
    b.style.transform = "translate(-50%,-50%)";
    b.onclick = function () { lianClick(it.side, it.w, b); };
    board.appendChild(b);
  });
  lianHud();
  lianSound(true, true);
  gameStartTimer();
}
/* 连连看专属音效：Ready-Go 开场 + 循环背景音乐（跟随 🔊 开关） */
function lianSound(on, withGo) {
  const st = GAME.lian;
  if (!st) return;
  try {
    if (on) {
      if (GAME.sound && withGo) { const go = new Audio("audio/game/lian-go.mp3?v=20261227e"); go.volume = 0.9; go.play().catch(function () {}); }
      if (GAME.sound) {
        const bgm = new Audio("audio/game/lian-bgm.mp3?v=20261227e");
        bgm.loop = true; bgm.volume = 0.45;
        bgm.play().catch(function () {});
        st.bgm = bgm;
      }
    } else if (st.bgm) { try { st.bgm.pause(); } catch (e) {} st.bgm = null; }
  } catch (e) {}
}

function lianHud() {
  const st = GAME.lian;
  if (!st) return;
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = Math.max(0, st.pairs.length - st.matched) + " 对";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!st.cfg.lives;
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

function lianSelect(side, w, el) {
  const st = GAME.lian;
  document.querySelectorAll("#gmLian .lian-item.sel").forEach(function (o) { o.classList.remove("sel"); });
  st.sel = { side: side, w: w, el: el };
  el.classList.add("sel");
  gameSfx.pick();
}

function lianLineBetween(a, b) {
  const svg = $("#gmLianSvg"), cols = $("#gmLianCols");
  if (!svg || !cols || !a || !b || !a.parentNode) return;
  const cr = cols.getBoundingClientRect();
  const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
  /* 上排英文 → 下排汉语：从上卡中心连到下卡中心（卡片压在线上层，重叠部分被盖住） */
  const x1 = ra.left + ra.width / 2 - cr.left, y1 = ra.top + ra.height / 2 - cr.top;
  const x2 = rb.left + rb.width / 2 - cr.left, y2 = rb.top + rb.height / 2 - cr.top;
  const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
  ln.setAttribute("x1", x1); ln.setAttribute("y1", y1);
  ln.setAttribute("x2", x2); ln.setAttribute("y2", y2);
  ln.setAttribute("stroke", "#fdd100"); ln.setAttribute("stroke-width", "3");
  ln.setAttribute("stroke-linecap", "round");
  svg.appendChild(ln);
}

function lianClick(side, w, el) {
  const st = GAME.lian;
  if (!st || st.finished || st.lock || !GAME.running || GAME.lock) return;
  if (st.sel && st.sel.side === side && st.sel.w.en === w.en) {
    el.classList.remove("sel"); st.sel = null; return;
  }
  if (!st.sel) { lianSelect(side, w, el); return; }
  const sel = st.sel;
  const wordItem = (sel.side === "l") ? sel.w : w;      /* 记错题用英文那侧 */
  const ok = sel.w.en === w.en;
  st.lock = true;
  if (ok) {
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    if (GAME.combo > MON.bestCombo) { MON.bestCombo = GAME.combo; saveMon(); }
    const gain = 10 + Math.min(10, GAME.combo) * 2;
    GAME.score += gain;
    monAddCoins(10); monAddExp(6);
    st.sel.el.classList.remove("sel");
    el.classList.remove("sel");
    st.sel.el.classList.add("done"); el.classList.add("done");
    st.sel.el.disabled = true; el.disabled = true;
    const ea = st.sel.el, eb = el;
    setTimeout(function () { if (ea.parentNode) ea.parentNode.removeChild(ea); if (eb.parentNode) eb.parentNode.removeChild(eb); }, 420);
    st.matched++;
    gameSfx.good();
    if (GAME.combo >= 3) gameSfx.combo();
    lianHud();
    if (st.matched >= st.pairs.length) { setTimeout(function () { lianFinish(true); }, 450); st.lock = false; return; }
    st.sel = null; st.lock = false;
  } else {
    st.mistakes++; st.wrongs++;
    GAME.combo = 0;
    monWrongAdd(wordItem);
    lvlMark(wordItem);
    monAddCoins(-5);
    gameSfx.bad();
    sel.el.classList.add("bad"); el.classList.add("bad");
    sel.el.classList.remove("sel");
    setTimeout(function () {
      sel.el.classList.remove("bad"); el.classList.remove("bad");
      if (GAME.lian === st) { st.sel = null; st.lock = false; }
    }, 500);
    if (st.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    lianHud();
    if (st.cfg.lives && GAME.lives <= 0) { setTimeout(function () { lianFinish(false); }, 550); }
  }
}

function lianFinish(win) {
  const st = GAME.lian;
  if (!st || st.finished) return;
  st.finished = true;
  lianCleanup();
  if (win) { monAddCoins(20); monAch("first"); }
  gmFinishGame({
    win: !!win,
    mode: "lian",
    score: GAME.score,
    used: Math.round((Date.now() - GAME.startedAt) / 1000),
    left: Math.max(0, st.pairs.length - st.matched),
    leftUnit: "对",
    title: (st.cfg.lives && GAME.lives <= 0) ? "生命用完了" : (st.cfg.time && GAME.timeLeft <= 0 ? "时间到啦" : "还有没连完的"),
    extra: "连对 " + st.matched + " / " + st.pairs.length + " 对 · 连错 " + st.mistakes + " 次 · 最高连击 ×" + GAME.bestCombo
  });
}

/* ---------- 短语大炮：准备一局 ---------- */
function gameStartPhrase() {
  const cfg = PHRASE_DIFF[GAME.diff] || PHRASE_DIFF.normal;
  const pool = gamePhrasePool();
  if (pool.length < 2) {
    toast("本课短语不够，先去管理页上传课文吧");
    return;
  }
  const pick = sample(pool, Math.min(cfg.rounds, pool.length));
  GAME.ph = {
    rounds: pick,
    idx: 0,
    slots: [],      /* 本回合待发射的单词块（打中就移除） */
    tray: [],       /* 已打中的单词（按顺序拼起来） */
    miss: 0,        /* 本回合打错次数 */
    done: 0         /* 已完成的短语数 */
  };
  GAME.roundWrong = {};
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.total = pick.length;
  GAME.lock = false;
  GAME.running = true;
  GAME.phReady = true;
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(true);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  /* 短语局没有"重排"（顺序是谜题的一部分），换成"听一遍" */
  const sh = $("#gmShuffle");
  if (sh) {
    sh.textContent = "🔊 听本句";
    sh.onclick = function () { phSpeakCurrent(); };
  }
  gameRenderPhraseRound(true);
  gameStartTimer();
}

/* 当前回合（第 idx 个短语）的目标与词块 */
function phRound() {
  const ph = GAME.ph;
  if (!ph || ph.idx >= ph.rounds.length) return null;
  const r = ph.rounds[ph.idx];
  return r;
}
function phSpeakCurrent() {
  const r = phRound();
  if (r) speak(r.en);
}

/* 渲染短语大炮的"弹匣"：把短语的单词块打乱排在棋盘上。first=true 表示新回合 */
function gameRenderPhraseRound(first) {
  const board = $("#gmBoard"), head = $("#gmPhHead"), tray = $("#gmTray");
  if (!board || !GAME.ph) return;
  const r = phRound();
  if (!r) { return; }
  if (first || !GAME.ph.slots.length) {
    GAME.ph.slots = shuffle(r.words.map(function (w, i) {
      return { id: "w" + i, text: w, shot: false };
    }));
    GAME.ph.tray = [];
    GAME.ph.miss = 0;
  }
  /* 目标横幅 */
  if (head) {
    head.classList.remove("hidden");
    head.innerHTML = '<div class="gm-ph-goal">🎯 第 ' + (GAME.ph.idx + 1) + ' / ' + GAME.roundsTotal() +
      ' 个短语 · 用大炮把单词块按顺序打下来</div>' +
      '<div class="gm-ph-zh">中文意思：<b>' + esc(r.zh) + '</b></div>';
  }
  /* 棋盘：3 列（手机上也好点） */
  board.style.setProperty("--cols", 3);
  board.style.setProperty("--rows", Math.ceil(GAME.ph.slots.length / 3));
  board.style.setProperty("--bg", 'url("' + GAME.bg + '")');
  board.classList.add("has-bg");
  let h = "";
  GAME.ph.slots.forEach(function (s) {
    if (s.shot) { h += '<div class="gm-card gone" data-id="' + s.id + '"></div>'; return; }
    h += '<button type="button" class="gm-card en open" data-id="' + s.id + '">' +
         '<span class="gm-face">' + esc(s.text) + '</span></button>';
  });
  board.innerHTML = h;
  $all("[data-id]", board).forEach(function (b) {
    b.onclick = function () { gamePhraseFire(b.getAttribute("data-id"), b); };
  });
  gameRenderTray();
  gameHud();
  /* 每次新回合先给一句"预告"：读中文意思，孩子知道要拼什么 */
  if (first) { phSpeakCurrent(); }
}
GAME.roundsTotal = function () { return GAME.total || 0; };

/* 托盘：已打中的单词按顺序排好，拼成短语 */
function gameRenderTray() {
  const tray = $("#gmTray");
  if (!tray || !GAME.ph) return;
  tray.classList.remove("hidden");
  let h = '<div class="gm-tray-label">📥 托盘（按顺序收集单词）</div><div class="gm-tray-slots">';
  const need = phRound() ? phRound().words.length : 0;
  for (let i = 0; i < need; i++) {
    const w = GAME.ph.tray[i];
    h += '<div class="gm-tray-slot' + (w ? " filled" : "") + '">' + (w ? esc(w) : "?") + '</div>';
  }
  h += '</div></div>';
  tray.innerHTML = h;
}

function gameBanner(html, cls) {
  const b = $("#gmBanner");
  if (!b) return;
  b.innerHTML = html;
  b.className = "gm-banner " + (cls || "");
  b.classList.remove("hidden");
  clearTimeout(b._t);
  b._t = setTimeout(function () { b.classList.add("hidden"); }, 2200);
}

/* 奖励时刻：棋盘清空，露出动物底图，中间写上刚拼出的短语 */
function phRevealBg(r) {
  const board = $("#gmBoard");
  if (!board) return;
  board.classList.add("reveal");
  board.innerHTML = '<div class="gm-reveal"><div class="gm-reveal-en">' + esc(r.en) + '</div>' +
                    '<div class="gm-reveal-zh">' + esc(r.zh) + '</div></div>';
  clearTimeout(board._t);
  board._t = setTimeout(function () { board.classList.remove("reveal"); }, 1600);
}

/* 点一个单词块 → 大炮瞄准并发射 */
function gamePhraseFire(id, btn) {
  if (!GAME.running && !GAME.phReady) return;
  if (GAME.lock || !GAME.ph) return;
  const r = phRound();
  if (!r) return;
  const slot = GAME.ph.slots.find(function (s) { return s.id === id; });
  if (!slot || slot.shot) return;
  const layer = $("#gmLayer"), barrel = $("#gmBarrel"), wheel = $("#gmWheel");
  GAME.lock = true;
  const want = r.words[GAME.ph.tray.length];  /* 下一个该收集的单词 */
  const ok = slot.text === want;
  fireCannonCore(layer, barrel, wheel, btn, function () {
    if (ok) {
      slot.shot = true;
      GAME.ph.tray.push(slot.text);
      gameSfx.good();
      GAME.score += 50 + (GAME.combo > 0 ? 10 : 0);
      GAME.combo++;
      if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    if (GAME.combo > MON.bestCombo) { MON.bestCombo = GAME.combo; }
      /* 整句收集完 → 庆祝并进入下一回合 */
      if (GAME.ph.tray.length >= r.words.length) {
        gameBanner('🎉 拼对啦！<b>' + esc(r.en) + '</b> = ' + esc(r.zh), "win");
        if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.win();
        GAME.ph.done++;
        GAME.ph.idx++;
        /* 奖励：把底图亮出来 1.5 秒，孩子看到自己拼出的短语写在动物图上 */
        phRevealBg(r);
        setTimeout(function () {
          GAME.lock = false;
          if (GAME.ph.idx >= GAME.ph.rounds.length) { gameOver(true); return; }
          gameRenderPhraseRound(true);
        }, 1600);
        return;
      }
      GAME.lock = false;
      gameRenderPhraseRound(false);
    } else {
      GAME.combo = 0;
      GAME.ph.miss++;
      lvlMark(GAME.ph.rounds[GAME.ph.idx]);
      gameSfx.bad();
      btn.classList.add("shake");
      setTimeout(function () { btn.classList.remove("shake"); }, 500);
      gameBanner('💨 这一块不是现在要的，现在要收集的是 <b>' + esc(want || "?") + '</b>', "miss");
      const cfg = PHRASE_DIFF[GAME.diff] || PHRASE_DIFF.normal;
      GAME.lock = false;
      if (cfg.lives) {
        GAME.lives = Math.max(0, GAME.lives - 1);
        gameHud();
        if (GAME.lives <= 0) { setTimeout(function () { gameOver(false); }, 900); return; }
      }
    }
  }, 260);
}

/* ---------- 点卡 ---------- */
/* 在一组已翻开的卡里找一对（英文 + 中文且词义相同） */
function gameFindPair(ids) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = GAME.cards.find(function (c) { return c.id === ids[i]; });
      const b = GAME.cards.find(function (c) { return c.id === ids[j]; });
      if (a && b && a.pair === b.pair && a.side !== b.side) return [a, b];
    }
  }
  return null;
}

function gameTap(id) {
  if (GAME.mode === "phrase") { return; }
  if (!GAME.running || GAME.lock) return;
  const card = GAME.cards.find(function (c) { return c.id === id; });
  if (!card || card.gone) return;
  {
    /* 再点一次取消选中（并盖回） */
    if (GAME.picked.indexOf(id) >= 0) {
      GAME.picked = GAME.picked.filter(function (x) { return x !== id; });
      if (GAME_DIFF[GAME.diff].flip) card.open = false;
      gameRenderBoard();
      return;
    }
    if (card.side === "en") speak(card.text);
    gameSfx.pick();
    /* 背面朝上的模式：翻开这一张，让玩家看到内容 */
    card.open = true;
    GAME.picked.push(id);

    const cfg = GAME_DIFF[GAME.diff];
    const maxOpen = cfg.maxOpen || 2;

    /* 每翻一张就检查：只要凑成一对就立刻消，不必等翻满 */
    const pair = gameFindPair(GAME.picked);

    /* 还没配对、也没翻满：继续等玩家翻下一张 */
    if (!pair && GAME.picked.length < maxOpen) {
      gameRenderBoard();
      return;
    }

    GAME.lock = true;
    gameRenderBoard();

    if (pair) {
      /* 配对成功：消掉这一对，其余翻开的卡原样保留、继续参与下一轮 */
      const now = Date.now();
      GAME.combo = (now - GAME.lastMatchAt < 4000) ? GAME.combo + 1 : 1;
      GAME.lastMatchAt = now;
      GAME.bestCombo = Math.max(GAME.bestCombo, GAME.combo);
      const bonus = Math.max(0, GAME.combo - 1) * 10;
      GAME.score += 100 + bonus;
      if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.good();
      pair.forEach(function (c) {
        const e = $('.gm-card[data-id="' + c.id + '"]');
        if (e) e.classList.add("boom");
      });
      setTimeout(function () {
        pair.forEach(function (c) { c.gone = true; });
        GAME.picked = GAME.picked.filter(function (x) {
          return pair[0].id !== x && pair[1].id !== x;
        });
        GAME.lock = false;
        gameRenderBoard();
        if (GAME.cards.every(function (c) { return c.gone; })) gameOver(true);
      }, 460);
    } else {
      /* 这组里没有一对：全部盖回去，扣命 */
      GAME.combo = 0;
      GAME.picked.forEach(function (id) {
        const c = GAME.cards.find(function (x) { return x.id === id; });
        if (c) lvlMark({ en: c.en || c.text });
      });
      gameSfx.bad();
      GAME.picked.forEach(function (x) {
        const e = $('.gm-card[data-id="' + x + '"]');
        if (e) e.classList.add("shake");
      });
      if (cfg.lives) {
        GAME.lives = Math.max(0, GAME.lives - 1);
        gameHud();
      }
      setTimeout(function () {
        GAME.picked.forEach(function (x) {
          const c = GAME.cards.find(function (y) { return y.id === x; });
          if (c && cfg.flip) c.open = false;
        });
        GAME.picked = [];
        GAME.lock = false;
        if (cfg.lives && GAME.lives <= 0) { gameOver(false); return; }
        gameRenderBoard();
      }, 620);
    }
  }
}

function gameShuffle() {
  if (GAME.mode === "escape") { escPlay(); return; }
  if (GAME.mode === "phrase") { phSpeakCurrent(); return; }
  if (!GAME.running) return;
  const alive = GAME.cards.filter(function (c) { return !c.gone; });
  const rest = GAME.cards.filter(function (c) { return c.gone; });
  GAME.cards = shuffle(alive).concat(rest);
  GAME.picked = [];
  /* 槽位不变：卡片换位置，但每张卡仍显示自己那块底图切片，拼图不会错位 */
  gameRenderBoard();
}

function gameQuit() {
  GAME.running = false;
  GAME.phReady = false;
  gameStopTimer();
  monStop();
  escCleanup();
  spellCleanup();
  posCleanup();
  grammarCleanup();
  buildCleanup();
  lianCleanup();
  GAME.mo = null;
  GAME.picked = [];
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("monster");
    const f = $("#gmField"); if (f) f.remove();
    const pr = $("#gmPrompt"); if (pr) pr.remove();
  }
  renderGameTab();
}

/* ---------- 结算 ---------- */
function gameOver(win) {
  lvlFinishRound(win);
  GAME.running = false;
  GAME.phReady = false;
  gameStopTimer();
  GAME.lock = true;
  const used = Math.round((Date.now() - GAME.startedAt) / 1000);
  const isPhrase = GAME.mode === "phrase";
  if (win) {
    if (!isPhrase) {
      const cfg = GAME_DIFF[GAME.diff];
      let bonus = 0;
      if (cfg.time && GAME.timeLeft > 0) bonus = GAME.timeLeft * 5;
      GAME.score += bonus;
    }
    gameSfx.win();
  } else {
    gameSfx.lose();
  }
  const lost = { score: GAME.score, time: used };
  const best = gameSaveBest(GAME.mode + ":" + GAME.diff, win ? lost : Object.assign({}, lost, { score: 0 }));
  const stars = win ? (GAME.bestCombo >= 5 ? 3 : (GAME.bestCombo >= 2 ? 2 : 1)) : 0;
  const box = $("#gmResult");
  if (!box) return;
  let h = '<div class="card gm-over ' + (win ? "win" : "lose") + '">';
  h += '<div class="gm-over-ico">' + (win ? "🎉" : "😢") + '</div>';
  h += '<div class="gm-over-t">' + (win ? "恭喜通关！" : "这次没成功") + '</div>';
  if (win) {
    h += '<div class="gm-stars">' + "★".repeat(stars) + "☆".repeat(3 - stars) + '</div>';
    h += '<div class="gm-over-s">最高连击 ×' + GAME.bestCombo + (isPhrase ? " · 完成 " + GAME.ph.done + " 个短语" : "") + '</div>';
  } else if (isPhrase && GAME.ph) {
    h += '<div class="gm-over-s">还剩 ' + (GAME.total - GAME.ph.done) + ' 个短语没拼完</div>';
  } else {
    h += '<div class="gm-over-s">还剩 ' + GAME.cards.filter(function (c) { return !c.gone; }).length + ' 张卡没消掉</div>';
  }
  h += '<div class="gm-over-grid">' +
       '<div><span>得分</span><b>' + GAME.score + '</b></div>' +
       '<div><span>用时</span><b>' + fmtTime(used) + '</b></div>' +
       '<div><span>最好</span><b>' + (best.score || 0) + '</b></div>' +
       '</div>';
  h += '<div class="gm-over-btns">' +
       '<button class="btn btn-primary btn-lg" id="gmAgain">🔁 再玩一局</button>' +
       '<button class="btn btn-ghost" id="gmChange">⚙ 换难度</button>' +
       '</div></div>';
  box.innerHTML = h;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "center" });
  $("#gmAgain").onclick = function () { gameStart(); box.classList.add("hidden"); };
  $("#gmChange").onclick = function () { renderGameTab(); };
}

/* ================= 初始化 ================= */
function toast(msg) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(function () { t.classList.remove("show"); }, 2600);
}

function initApp() {
  initCropObserver();
  loadSettings();
  loadWrong();
  initSRS();
  TTS.init();
  /* 先清除与内置单元重复的自定义课文（如「我的课本 Unit 2」），再恢复其余自定义课文 */
  dropDuplicateCustom(true);
  const saved = loadJSON(K_CUSTOM, null);
  if (saved && saved.rawText) {
    try {
      S.custom = buildCustom(saved.rawText, saved.title);
      S.custom.meanings = saved.meanings || {};
      /* 图片/音频存在 IndexedDB，异步挂回来（不阻塞首屏） */
      if (saved.assets) {
        restoreMedia(saved).then(function (ok) {
          if (!ok) return;
          /* 再把所有可能残留的旧 blob URL 统一复活一次 */
          return reviveAllBlobs().then(function () { return true; });
        }).then(function (ok) {
          if (!ok) return;
          /* 恢复完成后，把所有"会用到图片/音频"的页面重渲染一遍。
             以前只刷 scene/lesson，如果孩子停在听力页或词汇页，
             DOM 里还是恢复前的空 tracks，点播放没声音。 */
          const mediaTabs = ["lesson", "listen", "words", "phrases", "test"];
          if (mediaTabs.indexOf(S.tab) >= 0) {
            try { setTab(S.tab); } catch (e) { }
          }
        }).catch(function () { });
      }
    } catch (e) { S.custom = null; }
  }
  /* 顶栏 */
  const tabs = $("#tabs");
  renderTabs();
  syncAdminChrome();
  /* 隐藏入口①：连点页脚 5 次 */
  const fs_ = $("#footSecret");
  if (fs_) {
    let taps = 0, timer = null;
    fs_.onclick = function () {
      taps++;
      clearTimeout(timer);
      timer = setTimeout(function () { taps = 0; }, 1200);
      if (taps >= 5) {
        taps = 0;
        try { history.replaceState(null, "", location.pathname + "?admin=1" + location.hash); } catch (e) { }
        setTab("admin");
        toast("🔓 已进入管理页");
      }
    };
  }
  /* 隐藏入口②：地址栏带 ?admin=1 —— 由启动尾部统一决定落哪个页 */

  refreshLessonSel();
  $("#lessonSel").onchange = function (e) {
    switchLesson(e.target.value);
  };
  /* 手指一碰下拉框就预取单元数据，等真的切换时通常已就绪 */
  ["pointerdown", "focus"].forEach(function (evt) {
    $("#lessonSel").addEventListener(evt, function () { ensureUnits(); }, { once: true });
  });
  $("#fileInput").onchange = function (e) {
    const f = e.target.files[0];
    if (!f) return;
    if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") handlePdfFile(f);
    else readFileAsText(f, function (text) { handleUploadText(text, f.name.replace(/\.[^.]+$/, "")); });
    e.target.value = "";
  };
  $("#btnUpload").onclick = function () { $("#fileInput").click(); };
  $("#btnPaste").onclick = function () { openPasteModal(); };
  $("#btnHome").onclick = function () { setTab("lesson"); };
  $("#rateRange").value = S.rate;
  $("#rateVal").textContent = S.rate.toFixed(2) + "x";
  $("#rateRange").oninput = function (e) {
    S.rate = +e.target.value;
    $("#rateVal").textContent = S.rate.toFixed(2) + "x";
    saveJSON(K_SETTINGS, { rate: S.rate, autoSpeak: S.autoSpeak, voiceMode: S.voiceMode, unit: S.unit });
  };
  $("#autoSpeak").checked = S.autoSpeak;
  $("#autoSpeak").onchange = function (e) {
    S.autoSpeak = e.target.checked;
    saveJSON(K_SETTINGS, { rate: S.rate, autoSpeak: S.autoSpeak, voiceMode: S.voiceMode, unit: S.unit });
  };
  /* 发音源选择 */
  const vsel = $("#voiceSel");
  vsel.value = S.voiceMode;
  vsel.onchange = function (e) {
    S.voiceMode = e.target.value;
    TTS.mode = e.target.value;
    TTS.browserBroken = false;
    saveJSON(K_SETTINGS, { rate: S.rate, autoSpeak: S.autoSpeak, voiceMode: S.voiceMode, unit: S.unit });
    TTS.speak("Hello! Let's learn English together.");
  };
  /* 手机端：设置折叠开关 */
  $("#btnSettings").onclick = function () {
    $("#settingsRow").classList.toggle("show");
  };
  /* 粘贴弹窗 */
  $("#pasteCancel").onclick = closePasteModal;
  $("#pasteOk").onclick = function () {
    const t = $("#pasteArea").value;
    if (!t.trim()) { toast("请先粘贴课文文本"); return; }
    closePasteModal();
    handleUploadText(t, "粘贴的课文");
  };
  /* 扫描版 PDF 提示弹窗 */
  $("#scanClose").onclick = closeScanModal;
  $("#scanPaste").onclick = function () { closeScanModal(); openPasteModal(); };
  /* 支持 #词汇 等 hash 直达板块 */
  if (wantsAdmin()) {
    setTab("admin");
    return;
  }
  function bootFirstTab() {
    const h = (typeof location !== "undefined" ? location.hash || "" : "").replace("#", "");
    if (TABS.some(function (t) { return t[0] === h; })) {
      setTimeout(function () { setTab(h); }, 0);
    } else {
      setTab("lesson");
    }
  }
  if (!S.custom && S.unit !== "unit3" && !unitsReady()) ensureUnits(bootFirstTab);
  else bootFirstTab();
  /* 启动后后台预取当前单元词音频（隧道慢时也能点即响） */
  setTimeout(function () {
    try {
      const m = currentModel();
      TTS.prefetch(((m && m.words) || []).map(function (w) { return w.audio && w.audio.word; }).filter(Boolean), 5 * 1024 * 1024);
    } catch (e) {}
  }, 1200);
}
function openPasteModal() {
  $("#pasteModal").classList.remove("hidden");
  $("#pasteArea").focus();
}
function closePasteModal() { $("#pasteModal").classList.add("hidden"); }

/* iOS 音频解锁：首次触摸时激活 AudioContext 并预播一个静音音频，后续才允许自动/连续播放 */
(function () {
  if (typeof document === "undefined") return;
  let on = false;
  const silence = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=";
  function unlock() {
    if (on) return; on = true;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
    try { if (window.TTS && TTS.unlock) TTS.unlock(); } catch (e) {}
  }
  ["touchstart", "touchend", "pointerdown", "mousedown", "keydown"].forEach(function (ev) {
    document.addEventListener(ev, unlock, { once: true, passive: true });
  });
})();
if (typeof document !== "undefined" && typeof window !== "undefined") {
  window.APP = {
    buildCustom: buildCustom, parseText: parseText, lemma: lemma, genMixed: genMixed,
    genWordE2C: genWordE2C, genWordC2E: genWordC2E, genListenWord: genListenWord,
    genGrammar: genGrammar, genCloze: genCloze, genReorder: genReorder,
    genListenSent: genListenSent, genPassage: genPassage, genSrsReview: genSrsReview,
    mutateSentence: mutateSentence, builtinModel: builtinModel, genGrammarCustom: genGrammarCustom,
    buildCustomPassages: buildCustomPassages, startQuiz: startQuiz,
    state: S, srsAdd: srsAdd, srsUpdate: srsUpdate, srsItems: function () { return SRS.items; },
    currentModel: currentModel, switchLesson: switchLesson, handleUploadText: handleUploadText,
    scenes: (typeof SCENES !== "undefined" ? SCENES : []),
    sceneDialogue: sceneDialogue, cropBg: cropBg, regionAspect: regionAspect
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApp);
  else initApp();
}

/* ==================== 金币 · 宠物 · 成就（纯本地） ==================== */
const K_MON = "eclass.monster.v1";
const PET_STAGES = [
  { lv: 1, icon: "🐣", name: "蛋壳宝宝", need: 0 },
  { lv: 2, icon: "🐥", name: "小鸡学步", need: 80 },
  { lv: 3, icon: "🐤", name: "黄色小叽", need: 200 },
  { lv: 4, icon: "🐔", name: "神气小鸡", need: 400 },
  { lv: 5, icon: "🦅", name: "翱翔雄鹰", need: 700 }
];
const ACH_DEFS = [
  { id: "first", icon: "🎯", name: "初出茅庐", desc: "第一次通关任意游戏" },
  { id: "combo10", icon: "🔥", name: "连击高手", desc: "单局连击达到 10" },
  { id: "kill50", icon: "🏹", name: "消灭 50 只", desc: "累计击落 50 个单词" },
  { id: "coin100", icon: "💰", name: "小富翁", desc: "累计赚到 100 金币" },
  { id: "allwrong", icon: "👑", name: "魔王克星", desc: "把错题魔王殿清空一次" }
];
let MON = { coins: 0, exp: 0, level: 1, kills: 0, bestCombo: 0, wrong: {}, ach: {} };
let MON_LOADED = false;
function loadMon() {
  if (MON_LOADED) return MON;
  try {
    const d = loadJSON(K_MON, null);
    if (d && typeof d === "object") {
      Object.keys(d).forEach(function (k) { MON[k] = d[k]; });
    }
  } catch (e) {}
  MON.wrong = MON.wrong || {};
  MON.ach = MON.ach || {};
  MON_LOADED = true;
  return MON;
}
function saveMon() { try { saveJSON(K_MON, MON); } catch (e) {} }
function monPet() {
  loadMon();
  let p = PET_STAGES[0];
  PET_STAGES.forEach(function (s) { if (MON.exp >= s.need) p = s; });
  return p;
}
function monPetNext() {
  loadMon();
  const cur = monPet();
  return PET_STAGES.find(function (s) { return s.lv === cur.lv + 1; }) || null;
}
function monAddExp(n) {
  loadMon();
  const before = monPet().lv;
  MON.exp += Math.max(0, n | 0);
  const after = monPet().lv;
  if (after > before) { MON.level = after; monToast("🎉 宠物升级！" + monPet().icon + " " + monPet().name); }
  saveMon();
}
function monAddCoins(n) {
  loadMon();
  MON.coins = Math.max(0, MON.coins + (n | 0));
  if (MON.coins >= 100) monAch("coin100");
  saveMon();
}
function monAch(id) {
  loadMon();
  if (MON.ach[id]) return;
  const def = ACH_DEFS.find(function (a) { return a.id === id; });
  if (!def) return;
  MON.ach[id] = todayISO();
  saveMon();
  monToast("🏅 解锁成就：" + def.icon + " " + def.name);
}
function monToast(msg) { try { toast(msg); } catch (e) {} }
function monWrongAdd(w) {
  if (!w || !w.en) return;
  loadMon();
  const k = String(w.en).toLowerCase().trim();
  if (!k) return;
  MON.wrong[k] = MON.wrong[k] || { en: w.en, zh: w.zh || "", count: 0 };
  MON.wrong[k].count++;
  if (!MON.wrong[k].zh) MON.wrong[k].zh = w.zh || "";
  saveMon();
}
function monWrongList() {
  loadMon();
  return Object.keys(MON.wrong).map(function (k) { return MON.wrong[k]; })
    .sort(function (a, b) { return b.count - a.count; });
}
function monWrongClear() { loadMon(); MON.wrong = {}; saveMon(); }

/* ==================== 单词消灭怪兽 ==================== */
const MON_DIFF = {
  easy:   { key: "easy",   label: "简单", speed: 28, options: 3, lives: 0, time: 0,  total: 12,
            tip: "每轮一群小怪兽扛着单词掉下来，看清上方中文，点对那个单词，大炮就会轰掉它。慢慢掉，不计时。" },
  normal: { key: "normal", label: "普通", speed: 40, options: 4, lives: 3, time: 0,  total: 16,
            tip: "掉得更快，有 3 条命：漏掉正确那个或点错都会扣命。" },
  hard:   { key: "hard",   label: "困难", speed: 58, options: 5, lives: 2, time: 90, total: 20,
            tip: "飞快！90 秒限时，只允许错 2 次。看仔细再开炮。" }
};
function monPool() {
  const b = lvlBuild("word", true);
  
  return b.list.filter(function (w) { return w.en && w.zh; });
}
function gameMonsterStart() {
  const cfg = MON_DIFF[GAME.diff] || MON_DIFF.normal;
  const pool = monPool();
  if (pool.length < 3) { toast("词汇太少，先去管理页上传课文吧"); return; }
  loadMon();
  GAME.bg = gameNextBg();
  GAME.score = 0; GAME.combo = 0; GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0; GAME.timeLeft = cfg.time || 0;
  GAME.total = cfg.total; GAME.startedAt = Date.now();
  GAME.running = true; GAME.lock = false; GAME.roundWrong = {};
  GAME.mo = { cfg: cfg, batch: 0, items: [], correct: null, hits: 0, misses: 0, wrongs: 0,
              coins: 0, raf: null, lastTs: 0, fieldH: 320, finished: false };
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), cb = $("#gComboBox");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (cb) cb.classList.remove("hidden");
  /* 在舞台上挂提示条与落物区 */
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("monster");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="mon-prompt" id="gmPrompt"></div>' +
      '<div class="mon-field" id="gmField"></div>');
  }
  monHud();
  monSpawnBatch();
  gameStartTimer();
}
function monStop() {
  const mo = GAME.mo;
  if (mo && mo.raf) { cancelAnimationFrame(mo.raf); mo.raf = null; }
  if (GAME.mo) GAME.mo.stopped = true;
}
function monHud() {
  const gs = $("#gScore"), gl = $("#gLeft"), gc = $("#gCombo");
  if (gs) gs.textContent = GAME.score;
  if (gl) gl.textContent = Math.max(0, GAME.total - (GAME.mo ? GAME.mo.batch - 1 : 0));
  if (gc) gc.textContent = GAME.combo;
  const gl2 = $("#gLife");
  if (gl2) gl2.textContent = GAME.lives > 0 ? "❤".repeat(GAME.lives) : "∞";
  const coin = $("#gmCoin");
  if (coin && GAME.mo) coin.textContent = "🪙 " + GAME.mo.coins;
}
function monSpawnBatch() {
  const mo = GAME.mo;
  if (!mo || mo.finished) return;
  GAME.lock = false;
  const cfg = mo.cfg;
  if (mo.batch >= GAME.total) { monsterFinish(true); return; }
  if (cfg.lives && GAME.lives <= 0) { monsterFinish(false); return; }
  mo.batch++;
  const pool = monPool();
  const wrongs = monWrongList();
  let target = null;
  /* 错题魔王殿里的词有一半概率优先复现，逼着孩子多练错过的词 */
  if (wrongs.length && Math.random() < 0.5) {
    const w = wrongs[Math.floor(Math.random() * wrongs.length)];
    target = pool.find(function (x) { return String(x.en).toLowerCase() === String(w.en).toLowerCase(); }) || null;
  }
  if (!target) target = sample(pool, 1)[0];
  if (!target) { monsterFinish(true); return; }
  const others = pool.filter(function (x) { return x.en !== target.en; });
  const ds = sample(others, Math.min(cfg.options - 1, others.length));
  const opts = shuffle([target].concat(ds));
  mo.correct = target;
  mo.items = opts.map(function (w, i) {
    return { word: w, lane: i, lanes: opts.length, xp: (i + 0.5) / opts.length * 100, y: -20 - Math.random() * 30, dead: false };
  });
  /* 出题方向：中→英 / 英→中 / 混合 */
  const dir = (S.monDir === "mix") ? (Math.random() < 0.5 ? "zh2en" : "en2zh") : (S.monDir || "zh2en");
  mo.dir = dir;
  const pr = $("#gmPrompt");
  if (pr) {
    if (dir === "en2zh") {
      pr.innerHTML = '<span class="mon-ask">听单词，选中文：</span>' +
                     '<button class="mon-speak" id="gmMonSpeak" title="再听一遍">🔊</button> ' +
                     '<b class="mon-en">' + esc(target.en) + '</b>' +
                     '<span class="mon-coin" id="gmCoin">🪙 ' + mo.coins + '</span>';
      const sp = $("#gmMonSpeak");
      if (sp) sp.onclick = function () { speakWordOrPlay(target.en); };
      setTimeout(function () { if (GAME.mo === mo && !mo.finished) speakWordOrPlay(target.en); }, 120);
    } else {
      pr.innerHTML = '<span class="mon-ask">消灭它：</span><b>' + esc(target.zh) + '</b>' +
                     '<span class="mon-coin" id="gmCoin">🪙 ' + mo.coins + '</span>';
    }
  }
  monRenderField();
  monLoopStart();
}
function monRenderField() {
  const field = $("#gmField");
  const mo = GAME.mo;
  if (!field || !mo) return;
  mo.fieldH = field.clientHeight || 320;
  /* 底部大炮（每个批次重画一次，位置固定在正下方中央） */
  field.innerHTML =
    '<div class="mon-cannon" id="monCannon">' +
      '<i class="mon-base"></i><i class="mon-barrel" id="monBarrel"></i><i class="mon-wheel"></i>' +
    '</div>';
  mo.items.forEach(function (it, idx) {
    if (it.dead) return;
    const d = document.createElement("div");
    d.className = "mon-item";
    d.setAttribute("data-idx", String(idx));
    d.style.left = "calc(" + it.xp + "% - 60px)";
    if (it.sprite == null) it.sprite = idx % MON_SPRITES.length;
    /* 小怪兽图标 + 单词分开排：图标在上、很小，绝不压住单词 */
    const label = (mo.dir === "en2zh") ? (it.word.zh || it.word.en) : it.word.en;
    d.innerHTML = '<img class="mon-sprite" alt="" src="' + MON_SPRITES[it.sprite % MON_SPRITES.length] + '">' +
                  '<span class="mon-word' + (mo.dir === "en2zh" ? " mon-word-zh" : "") + '">' + esc(label) + '</span>';
    d.onclick = function () { monHit(it); };
    it.el = d;
    field.appendChild(d);
  });
  monPaint();
}
/* 开炮：把炮弹从炮口射向目标，命中处爆炸 */
function monFireAt(it) {
  return new Promise(function (resolve) {
    const field = $("#gmField"), cannon = $("#monCannon"), barrel = $("#monBarrel");
    if (!field || !cannon || !it.el) { resolve(); return; }
    const fr = field.getBoundingClientRect();
    const cr = cannon.getBoundingClientRect();
    const tr = it.el.getBoundingClientRect();
    const mx = cr.left + cr.width / 2 - fr.left;
    const my = cr.top + 16 - fr.top;                 /* 炮口位置 */
    const tx = tr.left + tr.width / 2 - fr.left;
    const ty = tr.top + tr.height * 0.45 - fr.top;   /* 瞄向气泡中部 */
    const ang = Math.atan2(tx - mx, my - ty) * 180 / Math.PI;  /* 0=向上 */
    if (barrel) barrel.style.transform = "translateX(-50%) rotate(" + Math.max(-72, Math.min(72, ang)) + "deg)";
    const shell = document.createElement("i");
    shell.className = "mon-shell";
    shell.style.left = mx + "px"; shell.style.top = my + "px";
    field.appendChild(shell);
    void shell.offsetWidth;                           /* 触发一次回流，让过渡生效 */
    shell.style.transform = "translate(" + (tx - mx) + "px," + (ty - my) + "px)";
    setTimeout(function () {
      if (shell.parentNode) shell.parentNode.removeChild(shell);
      monBoom(tx, ty);
      gameSfx.boom();
      resolve();
    }, 280);
  });
}
function monBoom(x, y, label) {
  const field = $("#gmField");
  if (!field) return;
  const b = document.createElement("i");
  b.className = "mon-boom";
  b.style.left = x + "px"; b.style.top = y + "px";
  field.appendChild(b);
  setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 520);
  if (label) {
    const f = document.createElement("i");
    f.className = "mon-float";
    f.textContent = label;
    f.style.left = (x + 10) + "px"; f.style.top = y + "px";
    field.appendChild(f);
    setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 760);
  }
}
function monPaint() {
  const mo = GAME.mo;
  if (!mo) return;
  mo.items.forEach(function (it) {
    if (it.el) it.el.style.transform = "translateY(" + it.y + "px)";
  });
}
function monLoopStart() {
  const mo = GAME.mo;
  if (!mo) return;
  mo.lastTs = performance.now();
  if (mo.raf) cancelAnimationFrame(mo.raf);
  function frame(ts) {
    const m = GAME.mo;
    if (!m || m.finished || !GAME.running) return;
    const dt = Math.min(0.05, (ts - m.lastTs) / 1000);
    m.lastTs = ts;
    const vy = m.cfg.speed;
    let alive = false;
    m.items.forEach(function (it) {
      if (it.dead) return;
      it.y += vy * dt;
      if (it.y > m.fieldH) { it.dead = true; }
      else alive = true;
    });
    monPaint();
    /* 正确泡泡掉出屏幕 = 漏掉 */
    if (m.items.every(function (it) { return it.dead; })) {
      m.misses++;
      GAME.combo = 0;
      if (m.cfg.lives) { GAME.lives = Math.max(0, GAME.lives - 1); gameSfx.lose(); }
      monHud();
      if (m.cfg.lives && GAME.lives <= 0) { monsterFinish(false); return; }
      setTimeout(function () { if (GAME.mo === m && !m.finished) monSpawnBatch(); }, 260);
      return;
    }
    m.raf = requestAnimationFrame(frame);
  }
  mo.raf = requestAnimationFrame(frame);
}
function monHit(it) {
  const mo = GAME.mo;
  if (!mo || mo.finished || it.dead || GAME.lock) return;
  if (it.word.en === mo.correct.en) {
    /* 命中正确：先开炮→炮弹飞到怪兽处爆炸→死亡嚎叫，再记分/下一批 */
    GAME.lock = true;
    monFireAt(it).then(function () {
      if (GAME.mo !== mo || mo.finished) { GAME.lock = false; return; }
      it.dead = true;
      mo.hits++;
      GAME.combo++;
      if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
      if (GAME.combo > MON.bestCombo) { MON.bestCombo = GAME.combo; saveMon(); }
      const gain = 10 + Math.min(10, GAME.combo) * 2;
      GAME.score += gain;
      mo.coins += 10;
      MON.kills++;
      monAddCoins(10);
      monAddExp(6);
      if (MON.kills >= 50) monAch("kill50");
      if (GAME.combo >= 10) monAch("combo10");
      gameSfx.monsterDie();
      if (it.el) {
        const r = it.el.getBoundingClientRect(), fr = $("#gmField").getBoundingClientRect();
        monBoom(r.left + r.width / 2 - fr.left, r.top + r.height * 0.45 - fr.top, "+" + gain);
        it.el.classList.add("dead");
        setTimeout(function () { if (it.el && it.el.parentNode) it.el.parentNode.removeChild(it.el); }, 200);
      }
      monHud();
      GAME.lock = false;
      if (mo.batch >= GAME.total) { setTimeout(function () { monsterFinish(true); }, 420); return; }
      setTimeout(function () { if (GAME.mo === mo && !mo.finished) monSpawnBatch(); }, 460);
    });
  } else {
    /* 点错：怪兽得意坏笑 */
    mo.wrongs++;
    GAME.combo = 0;
    monWrongAdd(it.word);
    lvlMark(it.word);
    monAddCoins(-5);
    mo.coins = Math.max(0, mo.coins - 5);
    gameSfx.taunt();
    if (it.el) {
      it.el.classList.add("bad");
      setTimeout(function () { if (it.el) it.el.classList.remove("bad"); }, 380);
    }
    if (mo.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    monHud();
    if (mo.cfg.lives && GAME.lives <= 0) { monsterFinish(false); }
  }
}
function monsterFinish(win) {
  const mo = GAME.mo;
  if (!mo || mo.finished) return;
  lvlFinishRound(win);
  mo.finished = true;
  monStop();
  GAME.running = false;
  gameStopTimer();
  if (win) { monAddCoins(20); mo.coins += 20; monAch("first"); gameSfx.win(); }
  else gameSfx.lose();
  const used = Math.round((Date.now() - GAME.startedAt) / 1000);
  const best = gameSaveBest("monster:" + GAME.diff, win ? { score: GAME.score, time: used } : { score: 0, time: used });
  const box = $("#gmResult");
  if (!box) return;
  let h = '<div class="card gm-over ' + (win ? "win" : "lose") + '">';
  h += '<div class="gm-over-ico">' + (win ? "🎉" : "😢") + '</div>';
  h += '<div class="gm-over-t">' + (win ? "怪物消灭成功！" : "再试一次吧") + '</div>';
  h += '<div class="gm-stars">' + "★".repeat(win ? (GAME.bestCombo >= 8 ? 3 : GAME.bestCombo >= 4 ? 2 : 1) : 0) +
       "☆".repeat(win ? (GAME.bestCombo >= 8 ? 0 : GAME.bestCombo >= 4 ? 1 : 2) : 3) + '</div>';
  h += '<div class="gm-over-s">击落 ' + mo.hits + ' 只 · 漏掉 ' + mo.misses + ' 只 · 打错 ' + mo.wrongs + ' 次 · 最高连击 ×' + GAME.bestCombo + '</div>';
  h += '<div class="gm-over-grid">' +
       '<div><span>得分</span><b>' + GAME.score + '</b></div>' +
       '<div><span>本局金币</span><b>🪙' + mo.coins + '</b></div>' +
       '<div><span>用时</span><b>' + fmtTime(used) + '</b></div>' +
       '</div>';
  const pet = monPet();
  h += '<div class="gm-pet-line">' + pet.icon + ' ' + pet.name + ' · 经验 ' + MON.exp + '</div>';
  h += '<div class="gm-over-btns">' +
       '<button class="btn btn-primary btn-lg" id="gmAgain">🔁 再玩一局</button>' +
       '<button class="btn btn-ghost" id="gmChange">⚙ 换难度</button>' +
       '</div></div>';
  box.innerHTML = h;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "center" });
  $("#gmAgain").onclick = function () { box.classList.add("hidden"); gameStart(); };
  $("#gmChange").onclick = function () { renderGameTab(); };
}

/* ==================== 听力密室逃脱 ==================== */
const ESC_DIFF = {
  easy:   { key: "easy",   label: "简单", rooms: 8,  options: 3, lives: 0, time: 0,  replay: true,
            tip: "听一句英文，点开写着它的那扇门。可以随便点 🔊 重听。" },
  normal: { key: "normal", label: "普通", rooms: 12, options: 4, lives: 3, time: 0,  replay: true,
            tip: "12 个房间，4 扇门里选 1 扇。点错扣命，共 3 条命。" },
  hard:   { key: "hard",   label: "困难", rooms: 16, options: 6, lives: 2, time: 90, replay: false,
            tip: "6 扇门只播一次，90 秒限时，只允许错 2 次。" }
};
function escPool() {
  const b = lvlBuild("word", true);
  
  return b.list.filter(function (w) { return w.en && w.zh; });
}
/* 听力密室的门上显示「中文释义（带词性）」，没有释义才退回英文单词 */
function escLabelOf(w) {
  if (w && w.zh) return (w.pos ? w.pos + " " : "") + w.zh;
  return (w && w.en) || "";
}
function gameEscapeStart() {
  const cfg = ESC_DIFF[GAME.diff] || ESC_DIFF.normal;
  const pool = escPool();
  if (pool.length < 3) { toast("词汇太少，先去管理页上传课文吧"); return; }
  escCleanup();                 /* 清掉上一局残留的密室/进度条，避免叠加 */
  loadMon();
  GAME.bg = gameNextBg();
  GAME.score = 0; GAME.combo = 0; GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0; GAME.timeLeft = cfg.time || 0;
  GAME.total = cfg.rooms; GAME.startedAt = Date.now();
  GAME.running = true; GAME.lock = false; GAME.roundWrong = {};
  GAME.esc = { cfg: cfg, room: 0, target: null, done: false, doorOpen: false, playedOnce: false,
               solved: 0, onRope: true };
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), cb = $("#gComboBox");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (cb) cb.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("escape");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="esc-head" id="gmEscHead"><button class="esc-play" id="gmEscPlay">🔊</button>' +
      '<span class="esc-hint">听一听，点开写着它意思的那扇门</span></div>' +
      '<div class="esc-prog" id="gmEscProg">' +
        '<div class="esc-prog-tent"></div>' +
        '<span class="esc-start">🏠</span><span class="esc-goal">🏁</span>' +
        '<div class="esc-rope"></div><span class="esc-post l"></span><span class="esc-post r"></span>' +
        '<div class="esc-track"></div><div class="esc-fill" id="gmEscFill"></div>' +
        '<div class="esc-monkey ride" id="gmMonkey">' +
          '<div class="esc-rider" role="img" aria-label="小猴骑车"></div>' +
        '</div>' +
        '<div class="esc-label" id="gmEscLabel">0 / ' + cfg.rooms + '</div>' +
      '</div>' +
      '<div class="esc-doors" id="gmDoors"></div>');
  }
  escHud();
  escProgUpdate();
  const pb = $("#gmEscPlay");
  if (pb) pb.onclick = function () { escPlay(); };
  escNextRoom();
  gameStartTimer();
}
function escHud() {
  const gs = $("#gScore"), gl = $("#gLeft"), gl2 = $("#gLife");
  if (gs) gs.textContent = GAME.score;
  if (gl) gl.textContent = Math.max(0, GAME.total - (GAME.esc ? GAME.esc.room : 0));
  if (gl2) gl2.textContent = GAME.lives > 0 ? "❤".repeat(GAME.lives) : "∞";
}
/* 小猴骑单车走钢丝：进度 = 已答对题数 / 总题数 */
function escProgUpdate() {
  const e = GAME.esc, mk = $("#gmMonkey"), lb = $("#gmEscLabel");
  if (!e) return;
  const total = GAME.total || 1;
  const pct = Math.max(0, Math.min(1, (e.solved || 0) / total));
  const left = 5 + pct * 90;                 /* 5% → 95%，避免贴纸被左右边缘裁掉 */
  if (mk) {
    mk.style.left = left + "%";
    mk.classList.toggle("ride", !!e.onRope && pct < 1);
  }
  if (lb) lb.textContent = (e.solved || 0) + " / " + total;
  const fill = $("#gmEscFill");
  if (fill) fill.style.width = (pct * 94) + "%";
}
/* 答错：小猴从钢丝上掉下去 */
function escMonkeyFall() {
  const mk = $("#gmMonkey");
  if (!mk) return;
  mk.classList.remove("ride", "climb");
  mk.classList.add("fall");
  setTimeout(function () { if (mk && GAME.esc && !GAME.esc.onRope) mk.classList.add("gone"); }, 600);
}
/* 答对后：小猴从下面爬回钢丝，继续前进 */
function escMonkeyBack() {
  const e = GAME.esc, mk = $("#gmMonkey");
  if (!e || !mk) return;
  e.onRope = true;
  mk.classList.remove("gone", "fall");
  mk.classList.add("climb");
  setTimeout(function () {
    if (mk) mk.classList.remove("climb");
    escProgUpdate();
  }, 500);
}
function escNextRoom() {
  const e = GAME.esc;
  if (!e || e.done) return;
  if (e.room >= GAME.total) { escapeFinish(true); return; }
  if (e.cfg.lives && GAME.lives <= 0) { escapeFinish(false); return; }
  e.room++;
  e.doorOpen = false;
  const pool = escPool();
  const wrongs = monWrongList();
  let target = null;
  if (wrongs.length && Math.random() < 0.4) {
    const w = wrongs[Math.floor(Math.random() * wrongs.length)];
    target = pool.find(function (x) { return String(x.en).toLowerCase() === String(w.en).toLowerCase(); }) || null;
  }
  if (!target) target = sample(pool, 1)[0];
  const others = pool.filter(function (x) { return x.en !== target.en; });
  const opts = shuffle([target].concat(sample(others, Math.min(e.cfg.options - 1, others.length))));
  e.target = target;
  const doors = $("#gmDoors");
  if (!doors) return;
  doors.innerHTML = "";
  opts.forEach(function (w, i) {
    const d = document.createElement("button");
    d.className = "esc-door";
    d.setAttribute("data-idx", String(i));
    d.innerHTML = '<span class="esc-door-n">' + (i + 1) + '</span><span class="esc-door-w' + (w.zh ? ' esc-door-zh' : '') + '">' + esc(escLabelOf(w)) + '</span>';
    d.onclick = function () { escPick(w, d); };
    doors.appendChild(d);
  });
  escHud();
  /* 播一次目标 */
  setTimeout(function () { if (GAME.esc === e && !e.done) escPlay(); }, 220);
}
function escPlay() {
  const e = GAME.esc;
  if (!e || !e.target) return;
  const btn = $("#gmEscPlay");
  if (btn) { btn.classList.add("ring"); setTimeout(function () { btn && btn.classList.remove("ring"); }, 500); }
  speakWordOrPlay(e.target.en);
}
function escPick(w, el) {
  const e = GAME.esc;
  if (!e || e.done || e.doorOpen) return;
  if (w.en === e.target.en) {
    e.doorOpen = true;
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    if (GAME.combo > MON.bestCombo) { MON.bestCombo = GAME.combo; }
    const gain = 12 + Math.min(10, GAME.combo) * 2;
    GAME.score += gain;
    monAddCoins(8); monAddExp(5);
    el.classList.add("open");
    el.innerHTML = '<span class="esc-door-open">🚪</span><span class="esc-door-w' + (w.zh ? ' esc-door-zh' : '') + '">' + esc(escLabelOf(w)) + '</span>';
    gameSfx.good();
    /* 进度：答对 +1，小猴前进；若刚掉下去就先爬回钢丝 */
    e.solved = (e.solved || 0) + 1;
    if (!e.onRope) escMonkeyBack(); else escProgUpdate();
    escHud();
    if (e.room >= GAME.total) {
      /* 最后一题：确保小猴骑到终点，再结算 */
      setTimeout(function () {
        if (!e.onRope) { e.onRope = true; const mk = $("#gmMonkey"); if (mk) mk.classList.remove("gone", "fall", "climb"); }
        escProgUpdate();
        setTimeout(function () { escapeFinish(true); }, 520);
      }, 420);
      return;
    }
    setTimeout(function () { if (GAME.esc === e && !e.done) escNextRoom(); }, 560);
  } else {
    GAME.combo = 0;
    monWrongAdd(w);
    lvlMark(w);
    monAddCoins(-5);
    gameSfx.lose();
    el.classList.add("bad");
    setTimeout(function () { el.classList.remove("bad"); }, 350);
    /* 答错：小猴掉下钢丝 */
    if (e.onRope) { e.onRope = false; escMonkeyFall(); }
    if (e.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    escHud();
    if (e.cfg.lives && GAME.lives <= 0) escapeFinish(false);
  }
}
function escapeFinish(win) {
  const e = GAME.esc;
  if (!e || e.done) return;
  lvlFinishRound(win);
  e.done = true;
  GAME.running = false;
  gameStopTimer();
  if (win) { monAddCoins(25); monAch("first"); gameSfx.win(); }
  else gameSfx.lose();
  const used = Math.round((Date.now() - GAME.startedAt) / 1000);
  const best = gameSaveBest("escape:" + GAME.diff, win ? { score: GAME.score, time: used } : { score: 0, time: used });
  const box = $("#gmResult");
  if (!box) return;
  let h = '<div class="card gm-over ' + (win ? "win" : "lose") + '">';
  h += '<div class="gm-over-ico">' + (win ? "🚪✨" : "😢") + '</div>';
  h += '<div class="gm-over-t">' + (win ? "逃出密室！" : "被卡在密室里了") + '</div>';
  h += '<div class="gm-over-s">闯过 ' + Math.min(GAME.total, e.room) + ' / ' + GAME.total + ' 间 · 最高连击 ×' + GAME.bestCombo + '</div>';
  h += '<div class="gm-over-grid">' +
       '<div><span>得分</span><b>' + GAME.score + '</b></div>' +
       '<div><span>用时</span><b>' + fmtTime(used) + '</b></div>' +
       '<div><span>最好</span><b>' + (best.score || 0) + '</b></div>' +
       '</div>';
  h += '<div class="gm-over-btns">' +
       '<button class="btn btn-primary btn-lg" id="gmAgain">🔁 再玩一局</button>' +
       '<button class="btn btn-ghost" id="gmChange">⚙ 换难度</button>' +
       '</div></div>';
  box.innerHTML = h;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "center" });
  $("#gmAgain").onclick = function () { box.classList.add("hidden"); gameStart(); };
  $("#gmChange").onclick = function () { renderGameTab(); };
}
function escCleanup() {
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("escape");
    const hd = $("#gmEscHead"); if (hd) hd.remove();
    const pg = $("#gmEscProg"); if (pg) pg.remove();
    const dd = $("#gmDoors"); if (dd) dd.remove();
  }
  GAME.esc = null;
}

/* ==================== 新增玩法：🔤 拼写工坊 / 🧺 词性分拣 ==================== */
/* 两个玩法共用的结算面板：不再复制 gameOver 的那 40 行 */
function gmFinishGame(opts) {
  const used = typeof opts.used === "number" ? opts.used : 0;
  const left = Math.max(0, opts.left || 0);
  GAME.running = false;
  GAME.phReady = false;
  gameStopTimer();
  GAME.lock = true;
  lvlFinishRound(!!opts.win);
  if (opts.win) gameSfx.win();
  else gameSfx.lose();
  const best = gameSaveBest(opts.mode + ":" + GAME.diff, { score: opts.score, time: used });
  const box = $("#gmResult");
  if (!box) return;
  const stars = opts.win ? (GAME.bestCombo >= 5 ? 3 : (GAME.bestCombo >= 2 ? 2 : 1)) : 0;
  let h = '<div class="card gm-over ' + (opts.win ? "win" : "lose") + '">';
  h += '<div class="gm-over-ico">' + (opts.win ? "🎉" : "😢") + '</div>';
  h += '<div class="gm-over-t">' + (opts.win ? "恭喜通关！" : esc(opts.title || "再试一次吧")) + '</div>';
  if (opts.win) h += '<div class="gm-stars">' + "★".repeat(stars) + "☆".repeat(3 - stars) + '</div>';
  if (opts.extra) h += '<div class="gm-over-s">' + esc(opts.extra) + '</div>';
  h += '<div class="gm-over-grid">' +
       '<div><span>得分</span><b>' + opts.score + '</b></div>' +
       '<div><span>用时</span><b>' + fmtTime(used) + '</b></div>' +
       '<div><span>剩余</span><b>' + left + ' ' + (opts.leftUnit || "个") + '</b></div>' +
       '</div>';
  h += '<div class="gm-over-btns">' +
       '<button class="btn btn-primary btn-lg" id="gmAgain">🔁 再玩一局</button>' +
       '<button class="btn btn-ghost" id="gmChange">🎮 换玩法</button>' +
       '</div></div>';
  box.innerHTML = h;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "center" });
  $("#gmAgain").onclick = function () { box.classList.add("hidden"); gameStart(); };
  $("#gmChange").onclick = function () { renderGameTab(); };
}

/* ---------- 拼写工坊 ---------- */
const SPELL_ALPHA = "abcdefghijklmnopqrstuvwxyz";

function spellCleanup() {
  if (GAME.sp) GAME.sp.finished = true;
  GAME.sp = null;
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("spell");
    const p = $("#gmSpell");
    if (p) p.remove();
  }
}

function spellHud() {
  const sp = GAME.sp;
  if (!sp) return;
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = Math.max(0, sp.words.length - sp.idx) + " 个";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!sp.cfg.lives;
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

function spellRender() {
  const sp = GAME.sp;
  if (!sp) return;
  const slots = $("#gmSpellSlots"), tiles = $("#gmSpellTiles");
  if (!slots || !tiles) return;
  let hs = "";
  sp.answer.forEach(function (ch, i) {
    const t = sp.entries[i];
    hs += '<div class="gm-spell-slot' + (t ? " filled" : "") + '" data-slot="' + i + '">' +
          (t ? esc(t.ch) : "") + '</div>';
  });
  slots.innerHTML = hs;
  let ht = "";
  sp.tiles.forEach(function (t) {
    ht += '<button type="button" class="gm-spell-tile' + (t.used ? " used" : "") +
          '" data-tile="' + t.id + '">' + esc(t.ch) + '</button>';
  });
  tiles.innerHTML = ht;
  $all("[data-tile]", tiles).forEach(function (b) {
    b.onclick = function () { spellTapTile(b.getAttribute("data-tile")); };
  });
}

function spellSpeak() {
  const sp = GAME.sp;
  if (!sp || !sp.target) return;
  speakWordOrPlay(sp.target.en);
}

function spellNextQuestion() {
  const sp = GAME.sp;
  if (!sp || sp.finished) return;
  if (sp.idx >= sp.words.length) { spellFinish(true); return; }
  const w = sp.words[sp.idx];
  sp.target = w;
  sp.answer = String(w.en).split("");
  sp.entries = [];
  sp.locked = false;
  /* 干扰字母：优先挑单词里没出现过的字母，避免孩子数错 */
  const used = {};
  sp.answer.forEach(function (ch) { used[String(ch).toLowerCase()] = 1; });
  const bag = SPELL_ALPHA.split("").filter(function (c) { return !used[c]; });
  const ds = sample(bag, 2);
  const all = [];
  sp.answer.forEach(function (ch, i) { all.push({ id: "a" + i, ch: ch, used: false }); });
  ds.forEach(function (ch, i) { all.push({ id: "d" + i, ch: ch, used: false }); });
  sp.tiles = shuffle(all);
  if ($("#gmSpellZh")) $("#gmSpellZh").textContent = w.zh;
  const hint = $("#gmSpellHint");
  if (hint) { hint.textContent = ""; hint.className = "gm-spell-hint"; }
  spellHud();
  spellRender();
  setTimeout(function () {
    if (GAME.sp === sp && !sp.finished && sp.target === w) spellSpeak();
  }, 180);
}

function spellTapTile(id) {
  const sp = GAME.sp;
  if (!sp || sp.finished || sp.locked) return;
  if (sp.entries.length >= sp.answer.length) return;
  let tile = null;
  sp.tiles.forEach(function (t) { if (t.id === id) tile = t; });
  if (!tile || tile.used) return;
  tile.used = true;
  sp.entries.push(tile);
  gameSfx.pick();
  spellRender();
  if (sp.entries.length === sp.answer.length) spellCheck();
}

function spellBackspace() {
  const sp = GAME.sp;
  if (!sp || sp.finished || sp.locked) return;
  const t = sp.entries.pop();
  if (!t) return;
  t.used = false;
  gameSfx.pick();
  spellRender();
}

function spellCheck() {
  const sp = GAME.sp;
  if (!sp || !sp.target) return;
  sp.locked = true;
  const typed = sp.entries.map(function (t) { return String(t.ch).toLowerCase(); }).join("");
  const right = String(sp.target.en).toLowerCase();
  const slots = $("#gmSpellSlots"), hint = $("#gmSpellHint");
  if (typed === right) {
    sp.correct++;
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    /* 连击每 +1 倍率 +1，最高 ×3（首题 ×1，连击 2 题 ×2，3 题起 ×3） */
    GAME.score += 10 * Math.min(3, GAME.combo);
    if (slots) { slots.classList.remove("bad"); slots.classList.add("ok"); }
    if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.good();
    spellHud();
    setTimeout(function () {
      if (GAME.sp !== sp || sp.finished) return;
      sp.idx++;
      spellNextQuestion();
    }, 400);
  } else {
    GAME.combo = 0;
    if (sp.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    if (slots) { slots.classList.remove("ok"); slots.classList.add("bad"); }
    gameSfx.bad();
    if (hint) { hint.textContent = "正确拼写：" + sp.target.en; hint.classList.add("show"); }
    spellHud();
    setTimeout(function () {
      if (GAME.sp !== sp || sp.finished) return;
      if (sp.cfg.lives && GAME.lives <= 0) { spellFinish(false); return; }
      sp.idx++;
      spellNextQuestion();
    }, 900);
  }
}

function spellFinish(win) {
  const sp = GAME.sp;
  if (!sp || sp.finished) return;
  sp.finished = true;
  const left = Math.max(0, sp.words.length - sp.idx);
  gmFinishGame({
    win: !!win,
    mode: "spell",
    score: GAME.score,
    used: Math.round((Date.now() - GAME.startedAt) / 1000),
    left: left,
    title: (sp.cfg.lives && GAME.lives <= 0) ? "生命用完了" : "时间到啦",
    extra: "拼对 " + sp.correct + " / " + sp.words.length + " 个 · 最高连击 ×" + GAME.bestCombo
  });
}

function spellStart() {
  const cfg = SPELL_DIFF[GAME.diff] || SPELL_DIFF.normal;
  const pool = spellPool(currentModel());
  if (!pool.length) { toast("词表里没有能逐字母拼写的单词，先去管理页上传课文吧"); return; }
  spellCleanup();
  const words = sample(pool, Math.min(cfg.words, pool.length));
  GAME.sp = { cfg: cfg, words: words, idx: 0, target: null, answer: [], tiles: [], entries: [],
              locked: false, finished: false, correct: 0 };
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.total = words.length;
  GAME.running = true;
  GAME.lock = false;
  GAME.roundWrong = {};
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), sh = $("#gmShuffle");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (sh) sh.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("spell");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="gm-spell" id="gmSpell">' +
        '<div class="gm-spell-ask">这个词怎么拼？' +
          '<button class="gm-spell-say" id="gmSpellSay" title="听发音">🔊</button></div>' +
        '<div class="gm-spell-zh" id="gmSpellZh"></div>' +
        '<div class="gm-spell-slots" id="gmSpellSlots"></div>' +
        '<div class="gm-spell-tiles" id="gmSpellTiles"></div>' +
        '<div class="gm-spell-tools">' +
          '<button class="btn btn-ghost gm-spell-tool" id="gmSpellBack">⌫ 退格</button>' +
          '<button class="btn btn-ghost gm-spell-tool" id="gmSpellAgain">🔊 再听一次</button>' +
        '</div>' +
        '<div class="gm-spell-hint" id="gmSpellHint"></div>' +
      '</div>');
  }
  const say = $("#gmSpellSay");
  if (say) say.onclick = function () { spellSpeak(); };
  const again = $("#gmSpellAgain");
  if (again) again.onclick = function () { spellSpeak(); };
  const back = $("#gmSpellBack");
  if (back) back.onclick = function () { spellBackspace(); };
  spellNextQuestion();
  gameStartTimer();
}

/* ---------- 词性分拣 ---------- */
const POS_EMOJI = { "n.": "🧸", "v.": "🏃", "adj.": "🌈", "adv.": "🚀", "pron.": "👤",
                    "prep.": "🧭", "num.": "🔢", "conj.": "🔗", "art.": "🎩", "modal": "💭" };
function posEmoji(p) { return POS_EMOJI[p] || "🧺"; }

function posCleanup() {
  if (GAME.pq) GAME.pq.finished = true;
  GAME.pq = null;
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("pos");
    const p = $("#gmPos");
    if (p) p.remove();
  }
}

function posHud() {
  const pq = GAME.pq;
  if (!pq) return;
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = Math.max(0, pq.items.length - pq.idx) + " 个";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!pq.cfg.lives;
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

function posSpeak() {
  const pq = GAME.pq;
  if (!pq) return;
  const it = pq.items[pq.idx];
  if (it) speakWordOrPlay(it.en);
}

function posRender() {
  const pq = GAME.pq;
  if (!pq) return;
  const it = pq.items[pq.idx];
  if (!it) return;
  const w = $("#gmPosWord");
  if (w) w.textContent = it.en;
  const bs = $("#gmPosBaskets");
  if (!bs) return;
  let h = "";
  pq.buckets.forEach(function (b) {
    h += '<button type="button" class="gm-pos-basket" data-basket="' + esc(b.pos) + '">' +
         '<span class="gm-pos-emoji">' + posEmoji(b.pos) + '</span>' +
         '<span class="gm-pos-label">' + esc(b.label) + '</span>' +
         '<span class="gm-pos-count">' + (pq.counts[b.pos] || 0) + '</span>' +
         '</button>';
  });
  bs.innerHTML = h;
  $all("[data-basket]", bs).forEach(function (b) {
    b.onclick = function () { posPick(b, b.getAttribute("data-basket")); };
  });
  const hint = $("#gmPosHint");
  if (hint) { hint.textContent = ""; hint.className = "gm-pos-hint"; }
  posHud();
}

function posNextQuestion() {
  const pq = GAME.pq;
  if (!pq || pq.finished) return;
  if (pq.idx >= pq.items.length) { posFinish(true); return; }
  pq.locked = false;
  posRender();
}

function posPick(btn, pos) {
  const pq = GAME.pq;
  if (!pq || pq.finished || pq.locked) return;
  const it = pq.items[pq.idx];
  if (!it) return;
  pq.locked = true;
  const bs = $("#gmPosBaskets");
  if (pos === it.pos) {
    btn.classList.add("ok");
    pq.counts[pos] = (pq.counts[pos] || 0) + 1;
    pq.correct++;
    const cnt = btn.querySelector(".gm-pos-count");
    if (cnt) cnt.textContent = pq.counts[pos];
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    GAME.score += 10;
    if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.good();
    posHud();
    setTimeout(function () {
      if (GAME.pq !== pq || pq.finished) return;
      pq.idx++;
      posNextQuestion();
    }, 340);
  } else {
    btn.classList.add("bad");
    const right = bs ? bs.querySelector('[data-basket="' + it.pos + '"]') : null;
    if (right) right.classList.add("right");
    GAME.combo = 0;
    if (pq.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    gameSfx.bad();
    const hint = $("#gmPosHint");
    if (hint) { hint.textContent = "「" + it.en + "」是" + it.label; hint.classList.add("show"); }
    posHud();
    setTimeout(function () {
      if (GAME.pq !== pq || pq.finished) return;
      if (pq.cfg.lives && GAME.lives <= 0) { posFinish(false); return; }
      pq.idx++;
      posNextQuestion();
    }, 700);
  }
}

function posFinish(win) {
  const pq = GAME.pq;
  if (!pq || pq.finished) return;
  pq.finished = true;
  const left = Math.max(0, pq.items.length - pq.idx);
  gmFinishGame({
    win: !!win,
    mode: "pos",
    score: GAME.score,
    used: Math.round((Date.now() - GAME.startedAt) / 1000),
    left: left,
    title: (pq.cfg.lives && GAME.lives <= 0) ? "生命用完了" : "时间到啦",
    extra: "分对 " + pq.correct + " / " + pq.items.length + " 个 · 最高连击 ×" + GAME.bestCombo
  });
}

function posStart() {
  const cfg = POS_DIFF[GAME.diff] || POS_DIFF.normal;
  const res = posPool(currentModel());
  if (res.buckets.length < 2 || res.items.length < 2) {
    toast("词表里的词性不够，先去管理页上传课文吧");
    return;
  }
  posCleanup();
  const qs = sample(res.items, Math.min(cfg.qs, res.items.length));
  GAME.pq = { cfg: cfg, buckets: res.buckets, items: qs, idx: 0, counts: {},
              locked: false, finished: false, correct: 0 };
  res.buckets.forEach(function (b) { GAME.pq.counts[b.pos] = 0; });
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.total = qs.length;
  GAME.running = true;
  GAME.lock = false;
  GAME.roundWrong = {};
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), sh = $("#gmShuffle");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (sh) sh.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("pos");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="gm-pos" id="gmPos">' +
        '<div class="gm-pos-q">它是什么词？</div>' +
        '<div class="gm-pos-card"><b id="gmPosWord"></b>' +
          '<button class="gm-pos-say" id="gmPosSay" title="听发音">🔊</button></div>' +
        '<div class="gm-pos-baskets" id="gmPosBaskets"></div>' +
        '<div class="gm-pos-hint" id="gmPosHint"></div>' +
      '</div>');
  }
  const say = $("#gmPosSay");
  if (say) say.onclick = function () { posSpeak(); };
  posNextQuestion();
  gameStartTimer();
}

/* ==================== 新增玩法：🔧 语法修理工 / 🧱 句子拼装 ==================== */
/* ---------- 语法修理工 ---------- */
function grammarCleanup() {
  if (GAME.gg) GAME.gg.finished = true;
  GAME.gg = null;
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("grammar");
    const p = $("#gmQuiz");
    if (p) p.remove();
  }
}

function grammarHud() {
  const gg = GAME.gg;
  if (!gg) return;
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = Math.max(0, gg.items.length - gg.idx) + " 题";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!gg.cfg.lives;
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

/* 题干里的 ____ 用 <b class="gm-blank"> 高亮 */
function grammarPromptHtml(text) {
  return esc(text).replace(/_{2,}/g, '<b class="gm-blank">____</b>');
}

function grammarRender() {
  const gg = GAME.gg;
  if (!gg) return;
  const q = gg.items[gg.idx];
  if (!q) return;
  const top = $("#gmQuizTop");
  if (top) {
    top.textContent = "第 " + (gg.idx + 1) + " / " + gg.items.length + " 题 · " +
      (q.sub || (q.kind === "cloze" ? "选词填空" : "语法"));
  }
  const qe = $("#gmQuizQ");
  if (qe) qe.innerHTML = grammarPromptHtml(q.prompt);
  const opts = $("#gmQuizOpts");
  if (!opts) return;
  let h = "";
  q.options.forEach(function (o, i) {
    h += '<button type="button" class="gm-quiz-opt" data-opt="' + i + '">' +
         '<span class="gm-quiz-letter">' + String.fromCharCode(65 + i) + '</span>' +
         '<span class="gm-quiz-text">' + esc(o) + '</span></button>';
  });
  opts.innerHTML = h;
  $all("[data-opt]", opts).forEach(function (b) {
    b.onclick = function () { grammarPick(b, parseInt(b.getAttribute("data-opt"), 10)); };
  });
  const hint = $("#gmQuizHint");
  if (hint) { hint.textContent = ""; hint.className = "gm-quiz-hint"; }
  grammarHud();
}

function grammarNextQuestion() {
  const gg = GAME.gg;
  if (!gg || gg.finished) return;
  if (gg.idx >= gg.items.length) { grammarFinish(true); return; }
  gg.locked = false;
  grammarRender();
}

function grammarPick(btn, i) {
  const gg = GAME.gg;
  if (!gg || gg.finished || gg.locked) return;
  const q = gg.items[gg.idx];
  if (!q) return;
  gg.locked = true;
  const opts = $all(".gm-quiz-opt");
  if (i === q.answer) {
    if (btn) btn.classList.add("ok");
    gg.correct++;
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    /* 连击加成同拼写工坊：首题 ×1，连击 2 题 ×2，3 题起 ×3 */
    GAME.score += 10 * Math.min(3, GAME.combo);
    if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.good();
    grammarHud();
    setTimeout(function () {
      if (GAME.gg !== gg || gg.finished) return;
      gg.idx++;
      grammarNextQuestion();
    }, 600);
  } else {
    if (btn) btn.classList.add("no");
    if (opts[q.answer]) opts[q.answer].classList.add("ok");
    GAME.combo = 0;
    if (gg.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    gameSfx.bad();
    const hint = $("#gmQuizHint");
    if (hint && q.explain) { hint.textContent = q.explain; hint.classList.add("show"); }
    grammarHud();
    setTimeout(function () {
      if (GAME.gg !== gg || gg.finished) return;
      if (gg.cfg.lives && GAME.lives <= 0) { grammarFinish(false); return; }
      gg.idx++;
      grammarNextQuestion();
    }, 1100);
  }
}

function grammarFinish(win) {
  const gg = GAME.gg;
  if (!gg || gg.finished) return;
  gg.finished = true;
  const left = Math.max(0, gg.items.length - gg.idx);
  gmFinishGame({
    win: !!win,
    mode: "grammar",
    score: GAME.score,
    used: Math.round((Date.now() - GAME.startedAt) / 1000),
    left: left,
    leftUnit: "题",
    title: (gg.cfg.lives && GAME.lives <= 0) ? "生命用完了" : "时间到啦",
    extra: "答对 " + gg.correct + " / " + gg.items.length + " 题 · 最高连击 ×" + GAME.bestCombo
  });
}

function grammarStart() {
  const cfg = GRAM_DIFF[GAME.diff] || GRAM_DIFF.normal;
  const pool = grammarPool(currentModel(), cfg.qs);
  if (pool.length < 2) {
    toast("本课还没有足够的语法题，先去管理页上传课文吧");
    return;
  }
  grammarCleanup();
  GAME.gg = { cfg: cfg, items: pool, idx: 0, locked: false, finished: false, correct: 0 };
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.total = pool.length;
  GAME.running = true;
  GAME.lock = false;
  GAME.roundWrong = {};
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), sh = $("#gmShuffle");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (sh) sh.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("grammar");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="gm-quiz" id="gmQuiz">' +
        '<div class="gm-quiz-top" id="gmQuizTop"></div>' +
        '<div class="gm-quiz-q" id="gmQuizQ"></div>' +
        '<div class="gm-quiz-opts" id="gmQuizOpts"></div>' +
        '<div class="gm-quiz-hint" id="gmQuizHint"></div>' +
      '</div>');
  }
  grammarNextQuestion();
  gameStartTimer();
}

/* ---------- 句子拼装 ---------- */
function buildCleanup() {
  if (GAME.bd) GAME.bd.finished = true;
  GAME.bd = null;
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.remove("build");
    const p = $("#gmBuild");
    if (p) p.remove();
  }
}

function buildHud() {
  const bd = GAME.bd;
  if (!bd) return;
  if ($("#gScore")) $("#gScore").textContent = GAME.score;
  if ($("#gLeft")) $("#gLeft").textContent = Math.max(0, bd.items.length - bd.idx) + " 句";
  if ($("#gTime")) $("#gTime").textContent = GAME.timeLeft + " 秒";
  const hasLives = !!bd.cfg.lives;
  if ($("#gLife")) $("#gLife").textContent = hasLives ? "❤".repeat(Math.max(0, GAME.lives)) : "";
  const lb = $("#gLifeBox");
  if (lb) lb.classList.toggle("hidden", !hasLives);
  if ($("#gCombo")) $("#gCombo").textContent = GAME.combo;
  const cb = $("#gComboBox");
  if (cb) cb.classList.toggle("hidden", GAME.combo < 2);
}

function buildSpeak() {
  const bd = GAME.bd;
  if (!bd || !bd.target) return;
  speakOrPlay(bd.target.sentence);
}

function buildRender() {
  const bd = GAME.bd;
  if (!bd || !bd.target) return;
  const zh = $("#gmBuildZh");
  if (zh) zh.textContent = bd.target.zh ? bd.target.zh : "听一听，把句子排好";
  const slotBox = $("#gmBuildSlots");
  if (slotBox) {
    const n = bd.target.tokens.length;
    let hs = "";
    for (let i = 0; i < n; i++) {
      const t = bd.entries[i];
      if (t) {
        hs += '<button type="button" class="gm-build-slot filled" data-entry="' + i + '">' +
              esc(t.word) + '</button>';
      } else {
        hs += '<div class="gm-build-slot"></div>';
      }
    }
    slotBox.innerHTML = hs;
    $all("[data-entry]", slotBox).forEach(function (b) {
      b.onclick = function () { buildTapSlot(parseInt(b.getAttribute("data-entry"), 10)); };
    });
  }
  const tileBox = $("#gmBuildTiles");
  if (tileBox) {
    let ht = "";
    bd.tiles.forEach(function (t) {
      ht += '<button type="button" class="gm-build-tile' + (t.used ? " used" : "") +
            '" data-tile="' + t.id + '">' + esc(t.word) + '</button>';
    });
    tileBox.innerHTML = ht;
    $all("[data-tile]", tileBox).forEach(function (b) {
      b.onclick = function () { buildTapTile(b.getAttribute("data-tile")); };
    });
  }
  buildHud();
}

function buildNextQuestion() {
  const bd = GAME.bd;
  if (!bd || bd.finished) return;
  if (bd.idx >= bd.items.length) { buildFinish(true); return; }
  const it = bd.items[bd.idx];
  bd.target = it;
  bd.entries = [];
  bd.locked = false;
  /* 单词块按"块"编号去重：同一句里两个 the 也是两块，各点各的 */
  bd.tiles = shuffle(it.tokens.map(function (w, i) {
    return { id: "t" + i, word: w, used: false };
  }));
  const hint = $("#gmBuildHint");
  if (hint) { hint.textContent = ""; hint.className = "gm-build-hint"; }
  const slotBox = $("#gmBuildSlots");
  if (slotBox) slotBox.className = "gm-build-slots";
  buildRender();
  setTimeout(function () {
    if (GAME.bd === bd && !bd.finished && bd.target === it) buildSpeak();
  }, 180);
}

function buildTapTile(id) {
  const bd = GAME.bd;
  if (!bd || bd.finished || bd.locked || !bd.target) return;
  if (bd.entries.length >= bd.target.tokens.length) return;
  let tile = null;
  bd.tiles.forEach(function (t) { if (t.id === id) tile = t; });
  if (!tile || tile.used) return;
  tile.used = true;
  bd.entries.push(tile);
  gameSfx.pick();
  buildRender();
  if (bd.entries.length === bd.target.tokens.length) buildCheck();
}

/* 点已填入的槽：把这块词放回词块区 */
function buildTapSlot(i) {
  const bd = GAME.bd;
  if (!bd || bd.finished || bd.locked) return;
  const t = bd.entries[i];
  if (!t) return;
  bd.entries.splice(i, 1);
  t.used = false;
  gameSfx.pick();
  buildRender();
}

function buildClear() {
  const bd = GAME.bd;
  if (!bd || bd.finished || bd.locked) return;
  bd.entries.forEach(function (t) { t.used = false; });
  bd.entries = [];
  gameSfx.pick();
  buildRender();
}

function buildCheck() {
  const bd = GAME.bd;
  if (!bd || !bd.target) return;
  bd.locked = true;
  const got = bd.entries.map(function (t) { return t.word; }).join(" ");
  const want = bd.target.tokens.join(" ");
  const slotBox = $("#gmBuildSlots"), hint = $("#gmBuildHint");
  if (got === want) {
    bd.correct++;
    GAME.combo++;
    if (GAME.combo > GAME.bestCombo) GAME.bestCombo = GAME.combo;
    GAME.score += 15;
    if (slotBox) { slotBox.classList.remove("bad"); slotBox.classList.add("ok"); }
    if (GAME.combo >= 3) gameSfx.combo(); else gameSfx.good();
    buildHud();
    setTimeout(function () {
      if (GAME.bd !== bd || bd.finished) return;
      bd.idx++;
      buildNextQuestion();
    }, 600);
  } else {
    GAME.combo = 0;
    if (bd.cfg.lives) GAME.lives = Math.max(0, GAME.lives - 1);
    if (slotBox) { slotBox.classList.remove("ok"); slotBox.classList.add("bad"); }
    gameSfx.bad();
    if (hint) { hint.textContent = "正确句子：" + bd.target.sentence; hint.classList.add("show"); }
    buildHud();
    setTimeout(function () {
      if (GAME.bd !== bd || bd.finished) return;
      if (bd.cfg.lives && GAME.lives <= 0) { buildFinish(false); return; }
      bd.idx++;
      buildNextQuestion();
    }, 1400);
  }
}

function buildFinish(win) {
  const bd = GAME.bd;
  if (!bd || bd.finished) return;
  bd.finished = true;
  const left = Math.max(0, bd.items.length - bd.idx);
  gmFinishGame({
    win: !!win,
    mode: "build",
    score: GAME.score,
    used: Math.round((Date.now() - GAME.startedAt) / 1000),
    left: left,
    leftUnit: "句",
    title: (bd.cfg.lives && GAME.lives <= 0) ? "生命用完了" : "时间到啦",
    extra: "拼对 " + bd.correct + " / " + bd.items.length + " 句 · 最高连击 ×" + GAME.bestCombo
  });
}

function buildStart() {
  const cfg = BUILD_DIFF[GAME.diff] || BUILD_DIFF.normal;
  const pool = buildPool(currentModel());
  if (!pool.length) {
    toast("课文里没有 4~9 个词的句子，先去管理页上传课文吧");
    return;
  }
  buildCleanup();
  const sents = sample(pool, Math.min(cfg.qs, pool.length));
  GAME.bd = { cfg: cfg, items: sents, idx: 0, target: null, tiles: [], entries: [],
              locked: false, finished: false, correct: 0 };
  GAME.score = 0;
  GAME.combo = 0;
  GAME.bestCombo = 0;
  GAME.lives = cfg.lives || 0;
  GAME.timeLeft = cfg.time || 0;
  GAME.total = sents.length;
  GAME.running = true;
  GAME.lock = false;
  GAME.roundWrong = {};
  GAME.startedAt = Date.now();
  $("#gmSetup").classList.add("hidden");
  $("#gmBoardWrap").classList.remove("hidden");
  $("#gmResult").classList.add("hidden");
  gameShowChrome(false);
  const tb = $("#gTimeBox"), lb = $("#gLifeBox"), sh = $("#gmShuffle");
  if (tb) tb.classList.toggle("hidden", !cfg.time);
  if (lb) lb.classList.toggle("hidden", !cfg.lives);
  if (sh) sh.classList.add("hidden");
  const stage = $("#gmStage");
  if (stage) {
    stage.classList.add("build");
    stage.insertAdjacentHTML("afterbegin",
      '<div class="gm-build" id="gmBuild">' +
        '<div class="gm-build-head">' +
          '<span class="gm-build-zh" id="gmBuildZh"></span>' +
          '<button class="gm-build-say" id="gmBuildSay" title="听一听">🔊</button>' +
        '</div>' +
        '<div class="gm-build-slots" id="gmBuildSlots"></div>' +
        '<div class="gm-build-tiles" id="gmBuildTiles"></div>' +
        '<div class="gm-build-tools">' +
          '<button class="btn btn-ghost gm-build-tool" id="gmBuildAgain">🔊 再听一遍</button>' +
          '<button class="btn btn-ghost gm-build-tool" id="gmBuildClear">↩ 全部清空</button>' +
        '</div>' +
        '<div class="gm-build-hint" id="gmBuildHint"></div>' +
      '</div>');
  }
  const say = $("#gmBuildSay");
  if (say) say.onclick = function () { buildSpeak(); };
  const again = $("#gmBuildAgain");
  if (again) again.onclick = function () { buildSpeak(); };
  const clear = $("#gmBuildClear");
  if (clear) clear.onclick = function () { buildClear(); };
  buildNextQuestion();
  gameStartTimer();
}
