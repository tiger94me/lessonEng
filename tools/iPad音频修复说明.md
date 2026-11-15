# lessonEng iPad 点击不出声 —— 修复说明

修复日期：2026-11-14 ｜ 涉及文件：`app.js`、`app.min.js`、`index.html`、`test.js`

---

## 一、现象

在 iPad（Safari）上点发音按钮 🔊 没有声音：按钮有按下反馈，界面不报错，但既不念原声也不念合成音。桌面 Chrome 正常。

---

## 二、根因

两个 iOS 特有的行为叠在一起，正好都打在 `playAudioRange()` 上（课文原声片段就走这条路径）：

**1. `playbackRate` 赋值抛异常**

iPad Safari 在 `readyState === HAVE_NOTHING(0)` 时给 `HTMLMediaElement.playbackRate` 赋值会抛 `InvalidStateError`。
原代码：

```js
a.playbackRate = Math.min(2, Math.max(0.5, S.rate));   // ← iPad 在这里抛异常
```

异常从 `playAudioRange()` 一路抛到 `onclick` 处理函数外面，后面的 `play()` 根本没执行，`speakOrPlay()` 里的合成音兜底也没机会跑——所以是"点了没用，也不报错"。

作者其实知道这个坑（`_safeRate` 的注释写着"Safari 在 readyState=0 时设置 playbackRate 可能抛异常"），但只有 `_startPlay` 用了这个安全函数，`playAudioRange` 和 `_speakOnline` 漏掉了。

**2. `play()` 被推迟到手势之外**

原代码在没有元数据时先挂 `onloadedmetadata`，等加载完再调 `play()`：

```js
if (a.readyState >= 1) seek(); else { a.onloadedmetadata = seek; ... }
```

iOS 要求 `play()` 必须在用户手势的同步调用栈里。等 `loadedmetadata` 回调再 play，手势上下文已经丢失，即使不抛异常也会被拒播。

---

## 三、改动（4 处，共 69 行 diff）

| # | 位置 | 改动 |
|---|---|---|
| 1 | `playAudioRange()` | `a.playbackRate = ...` → `TTS._safeRate(a, S.rate)`（内部 try/catch，并在 `canplay` 后重设） |
| 2 | `playAudioRange()` | 改为**同步**执行：先 `currentTime = start`（规范允许在 HAVE_NOTHING 阶段设置"默认起播位置"），立刻 `play()`；`loadedmetadata` 到达后再校准一次起点；2.5 秒看门狗保留 |
| 3 | `TTS._speakOnline()` | 同样的 `playbackRate` 裸赋值 → `self._safeRate(...)`（在线 TTS 在 iPad 上原本也会被同一条规则打死） |
| 4 | `speakOrPlay()` | 把 `playAudioRange(...)` 包进 try/catch，异常时 `started=false`，落到原有的 `speak()` 合成音兜底，绝不让点击处理函数崩掉 |

另外加了一行 iOS 17+ 的会话声明（在首次触摸的解锁函数里）：

```js
try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
```

这让网页音频按"媒体播放"处理，**侧边静音开关不会再把声音掐掉**（iPad 上"有画面没声音"的第二大原因）。Safari 16.4 以下没有这个 API，被 try/catch 与存在性判断挡掉。

---

## 四、测试

| 测试 | 结果 |
|---|---|
| `node .safari-audio-test.js`（新增，模拟 iPad 语义：`readyState=0` 时 `playbackRate` setter 抛 `InvalidStateError`） | **4/4 通过**（修复前 4/4 全部失败，复现了 iPad 的异常） |
| `node test.js`（原有冒烟测试：题库生成、单元数据、时间轴对齐） | 全部通过 ✅ |
| `node --check app.js` / `app.min.js` | 语法通过 |
| 无头 Chromium + 注入 iPad 播放语义，真实加载页面点按钮 | `__appStarted=true`；点击 `[data-say]` 无异常抛出；`play()` 被调用且 `currentTime` 等于片段起点（1.5s）；无未捕获 Promise 拒绝 |

新增的 `.safari-audio-test.js` 可以直接留在仓库里当回归测试——以后谁再动音频代码，跑一下就知道会不会又在 iPad 上炸。

---

## 五、怎么部署

1. 把 `app.js`、`app.min.js`、`index.html` 覆盖到仓库根目录；
2. `index.html` 里的版本号已从 `?v=20261114h` 改成 `?v=20261114i`，iPad 会因此重新拉脚本（不改版本号的话，Safari 很可能继续用缓存里的旧 `app.min.js`，看起来像"修了没用"）；
3. 上传后**在 iPad 上强制刷新**：设置 → Safari → 清除历史记录与网站数据，或长按刷新按钮选"重新加载不使用缓存"；
4. 建议先在一台 iPad 上点几下课文句子和单词卡确认出声。

`app.min.js` 是用 `npx terser app.js -c -m` 重新生成的（197,629 字节，和原构建方式一致），不是手改的压缩文件。

---

## 六、如果修完还是没声音

按这个顺序排查，前两条最常见：

1. **侧边静音开关**——iPad 右侧的物理开关如果拨到静音位，网页媒体声音会被静音（本次已加 `audioSession=playback` 缓解，但 iOS 16.4 以下无效）；
2. **音量**——媒体音量不等于铃声音量，播放时按一下音量键看有没有出现"音量"条；
3. 蓝牙耳机/音箱还连着，声音跑到别的设备去了；
4. Safari 地址栏左侧「ᴀA」→ 网站设置 → 确认没有把"自动播放/媒体"关掉；
5. 打开"设置 → 辅助功能 → 音频/视觉"，确认没有开单声道/降噪之类的特殊处理；
6. 若仍无声，把 iPad 型号 + iOS 版本告诉我，可以再加一层 Web Audio 解码播放的兜底通道（不依赖 `<audio>` 元素，能绕开更多媒体策略限制）。

---

## 七、文件清单

```
app.js                 修复后的源码（4 处改动）
app.min.js             用 terser 重新压缩的产物（index.html 实际加载的就是它）
index.html             版本号 20261114h → 20261114i
test.js                只改了三行硬编码路径（/home/ubun/work/unit3/ → __dirname），可跨机器跑
.safari-audio-test.js  新增：iPad 音频行为回归测试
lessonEng-audio-fix.patch  与上游 app.js 的 unified diff（69 行）
```
