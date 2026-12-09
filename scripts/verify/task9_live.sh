#!/usr/bin/env bash
# Task 9 live: dashboard (staff) shows the adjusted total; paying the remainder the dashboard shows takes the job to Done in Workiz.
source "$(dirname "$0")/lib.sh"
echo "Task 9 live: dashboard integration"
S=$(wjwt "$TS_EMAIL" "$TS_PW"); J1=$(wjwt "$TW1_EMAIL" "$TW1_PW")
wstatus(){ curl -s "$SB_URL/functions/v1/workiz-list-items?jobId=$1" -H "Authorization: Bearer $SB_ANON" -H "apikey: $SB_ANON" | jq -r .status; }
wait_status(){ for i in 1 2 3 4 5 6 7 8; do s=$(wstatus "$1"); [ "$s" = "$2" ] && break; sleep 4; done; echo "$s"; }
ID=$(new_job "TEST Worker" '{"customer_name":"TEST DashAdj","stripe_customer_id":"cus_TESTFAKE","card_last4":"4242"}')
WJ=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$ID\"}" | jq -r .workiz_job_id)
fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$ID\",\"event\":\"deposit\",\"amount\":100}" >/dev/null
fnr "$J1" job-revise "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"dash live check\"}"
check "worker's owed is 225" 225 "$(echo "$R" | jq -r .owed)"
cd "$(dirname "$0")/../.."
OUT=/private/tmp/claude-501/s/129763815612/scratchpad
python3 scripts/make_preview.py dashboard.html - $OUT/pv_live9.html --test scripts/tests/dashboard_task9_live.js --run --token "$S" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "dashboard page checks" || bad "dashboard page checks" "see above"
checkn "db: offline_paid 225" 225 "$(bk $ID offline_paid)"
check "workiz job Done after the dashboard payment" Done "$(wait_status $WJ Done)"
check "app status done" done "$(bk $ID status)"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
