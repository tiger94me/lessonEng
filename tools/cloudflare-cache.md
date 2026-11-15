# Cloudflare 边缘长缓存规则（给 eng.fjyy.eu.org 提速）

现状（实测）：静态资源 `cache-control: max-age=14400`（4 小时），首次 MISS、之后 HIT；
每次过期都要回源（github.io，国内慢、TTFB 1~4s）。

目标：JS/CSS/图片/音频命中边缘缓存 **1 个月**，二次访问 TTFB 降到几十毫秒。

## 方式 A：控制台点几下（2 分钟，推荐）

1. 打开 Cloudflare 控制台 → 选择域名 `fjyy.eu.org` → 左侧 **Caching → Cache Rules**（缓存 → 缓存规则）
2. **Create rule**（创建规则），名称如 `static-long-cache`
3. **When incoming requests match**（匹配条件）用表达式编辑器，粘贴：
   ```
   (http.request.uri.path.extension in {"js" "css" "jpg" "jpeg" "png" "webp" "gif" "svg" "ico" "mp3" "wav" "woff" "woff2" "ttf"})
   ```
4. **Then**（设置）：
   - Cache eligibility：**Eligible for cache**
   - Edge TTL：**Ignore cache-control header and use this TTL** → **1 month**
   - Browser TTL：**Override origin** → **1 month**
   - （Cache Key 保持默认：包含查询串，这样 `?v=` 自动分版本）
5. 保存 → 回到 Caching → **Purge Everything**（清一次全站缓存）
6. 验证：见 `tools/check-cache.sh`

> HTML 不要加进这条规则（保持不缓存/短缓存），避免更新主页时看不到新版。

## 方式 B：API 自动建（需要 Token）

1. Cloudflare → My Profile → API Tokens → Create Token → 自定义：
   - 权限：**Zone · Cache Rules · Edit**、**Zone · Zone · Read**
   - 资源：仅 `fjyy.eu.org` 这个 Zone
2. 拿到 Token 和 Zone ID（域名概览页右下角「Zone ID」），然后：
   ```sh
   export CF_API_TOKEN=xxxx
   export CF_ZONE_ID=yyyy
   sh tools/cf-cache-rule.sh
   ```
3. 脚本会：查询现有 http_request_cache_settings 规则 → 合并写入 → 输出结果。

## 验证

```sh
sh tools/check-cache.sh
```
期望：`cf-cache-status: HIT`，`cache-control: max-age=2592000`（30 天）。
