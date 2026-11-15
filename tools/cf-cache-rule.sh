#!/bin/sh
# 用 Cloudflare API 创建/更新「静态资源 1 个月边缘缓存」规则
# 需要：CF_API_TOKEN（Zone.Cache Rules.Edit + Zone.Zone.Read）、CF_ZONE_ID
set -e
: "${CF_API_TOKEN:?请先 export CF_API_TOKEN=...}"
: "${CF_ZONE_ID:?请先 export CF_ZONE_ID=...}"
API="https://api.cloudflare.com/client/v4/zones/$CF_ZONE_ID/rulesets/phases/http_request_cache_settings/entrypoint"
RULE='{
  "action": "set_cache_settings",
  "description": "static-long-cache (lessonEng)",
  "expression": "(http.request.uri.path.extension in {\"js\" \"css\" \"jpg\" \"jpeg\" \"png\" \"webp\" \"gif\" \"svg\" \"ico\" \"mp3\" \"wav\" \"woff\" \"woff2\" \"ttf\"})",
  "action_parameters": {
    "cache": true,
    "edge_ttl": { "mode": "override_origin", "default": 2592000 },
    "browser_ttl": { "mode": "override_origin", "default": 2592000 }
  }
}'
# 读取现有入口规则（若不存在会 404）
CUR=$(curl -s -H "Authorization: Bearer $CF_API_TOKEN" "$API")
if echo "$CUR" | grep -q '"success":true'; then
  RULES=$(echo "$CUR" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(json.dumps(d["result"].get("rules",[])))')
else
  RULES='[]'
fi
BODY=$(python3 - "$RULE" "$RULES" <<'PY'
import sys,json
rule=json.loads(sys.argv[1]); rules=json.loads(sys.argv[2])
rules=[r for r in rules if not str(r.get("description","")).startswith("static-long-cache")]
rules.append(rule)
print(json.dumps({"rules":rules}))
PY
)
echo "$BODY" | curl -s -X PUT "$API" -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" --data @- \
 | python3 -c 'import sys,json;d=json.load(sys.stdin);print("success:",d.get("success"));print(json.dumps(d.get("errors"),ensure_ascii=False))'
