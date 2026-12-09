# Shared helpers for verify scripts. Requires: SB_URL SB_ANON SB_SECRET TW1_EMAIL TW1_PW TW2_EMAIL TW2_PW
set -u
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  PASS: $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL: $1  ($2)"; }
check(){ # check "name" expected actual
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected [$2] got [$3]"; fi; }
checkn(){ # numeric compare
  if awk -v a="$2" -v b="$3" 'BEGIN{exit !(a!="" && b!="" && a!="null" && b!="null" && (a-b<0.005 && b-a<0.005))}'; then ok "$1"; else bad "$1" "expected [$2] got [$3]"; fi; }
summary(){ echo "== $PASS passed, $FAIL failed"; [ "$FAIL" -eq 0 ]; }

svc()  { # svc METHOD path [json]  (service role, REST)
  curl -s -X "$1" "$SB_URL/rest/v1/$2" -H "apikey: $SB_SECRET" -H "Authorization: Bearer $SB_SECRET" \
    -H "Content-Type: application/json" -H "Prefer: return=representation" ${3:+-d "$3"}; }
wjwt() { # wjwt email password -> access token
  curl -s -X POST "$SB_URL/auth/v1/token?grant_type=password" -H "apikey: $SB_ANON" -H "Content-Type: application/json" \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" | jq -r .access_token; }
wrest() { # wrest JWT METHOD path [json]  (as a logged-in user)
  local t="$1" m="$2" p="$3" b="${4:-}"
  curl -s -X "$m" "$SB_URL/rest/v1/$p" -H "apikey: $SB_ANON" -H "Authorization: Bearer $t" \
    -H "Content-Type: application/json" -H "Prefer: return=representation" ${b:+-d "$b"}; }
fn() { # fn JWT name json -> response body ; sets FN_CODE
  local out; out=$(curl -s -w '\n%{http_code}' -X POST "$SB_URL/functions/v1/$2" -H "apikey: $SB_ANON" \
    -H "Authorization: Bearer $1" -H "Content-Type: application/json" -d "$3")
  FN_CODE=$(echo "$out" | tail -1); echo "$out" | sed '$d'; }
fnr() { # fnr JWT name json -> sets R (body) and FN_CODE in the current shell
  local out; out=$(curl -s -w '\n%{http_code}' -X POST "$SB_URL/functions/v1/$2" -H "apikey: $SB_ANON" \
    -H "Authorization: Bearer $1" -H "Content-Type: application/json" -d "$3")
  FN_CODE=$(echo "$out" | tail -1); R=$(echo "$out" | sed '$d'); }
worker_id() { svc GET "workers?name=eq.${1// /%20}&select=id" | jq -r '.[0].id'; }
# new_job WORKER_NAME ["extra json fields merged in"] -> prints booking id
new_job() {
  local wid; wid=$(worker_id "$1")
  local base='{"customer_name":"TEST Verify","phone":"0000000000","email":"test@example.com","address":"1 Test St","market":"Test","base":"counters","size":"standard","sink_count":1,"island":"large","addons":["stovetop","oven"],"service_date":"'"$(date +%F)"'","time_slot":"Morning","estimate":375,"deposit_paid":100,"deposit_status":"paid","status":"confirmed","assigned_worker_id":"'"$wid"'"}'
  local extra="${2:-}"; [ -z "$extra" ] && extra='{}'
  local body; body=$(echo "$base" | jq -c --argjson x "$extra" '. + $x')
  svc POST bookings "$body" | jq -r '.[0].id'; }
bk() { svc GET "bookings?id=eq.$1&select=$2" | jq -r ".[0].$2"; }
