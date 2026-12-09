#!/usr/bin/env bash
# Live: admin Payments-to-collect records a payment; the office balance updates and Workiz is mirrored.
source "$(dirname "$0")/lib.sh"
echo "Admin collect (live)"
S=$(wjwt "$TS_EMAIL" "$TS_PW"); J1=$(wjwt "$TW1_EMAIL" "$TW1_PW")
wstatus(){ curl -s "$SB_URL/functions/v1/workiz-list-items?jobId=$1" -H "Authorization: Bearer $SB_ANON" -H "apikey: $SB_ANON" | jq -r .status; }
wait_status(){ for i in 1 2 3 4 5 6 7 8; do s=$(wstatus "$1"); [ "$s" = "$2" ] && break; sleep 4; done; echo "$s"; }
ID=$(new_job "TEST Worker" '{"customer_name":"TEST CollectLive"}')
WJ=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$ID\"}" | jq -r .workiz_job_id)
fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$ID\",\"event\":\"deposit\",\"amount\":100}" >/dev/null
# worker files it as "didn't pay yet" -> filed, not paid in full, 175 still owed (estimate 375, deposit 100, removed oven+island? no: full job)
fnr "$J1" job-file "{\"booking_id\":\"$ID\",\"action\":\"file\",\"form\":{\"items_done\":[\"counters:standard\",\"island:large\",\"addon:stovetop\",\"addon:oven\"],\"kitchen_min\":60,\"drive_min\":15,\"cash_received\":0,\"pay_method\":\"unpaid\",\"worker_notes\":\"collect live\"}}"
check "filed unpaid ok" true "$(echo "$R" | jq -r .ok)"
check "not paid in full" false "$(bk $ID paid_in_full)"
cd "$(dirname "$0")/../.."
OUT=/private/tmp/claude-501/s/129763815612/scratchpad
python3 scripts/make_preview.py admin.html - $OUT/pv_live_collect.html --test scripts/tests/admin_collect_live.js --run --token "$S" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "collect page checks" || bad "collect page checks" "see above"
checkn "db: offline_paid now 275" 275 "$(bk $ID offline_paid)"
check "db: paid_in_full now true" true "$(bk $ID paid_in_full)"
check "workiz job Done after collecting the balance" Done "$(wait_status $WJ Done)"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
