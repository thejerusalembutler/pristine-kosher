#!/usr/bin/env bash
# Task 8 live: admin console as a STAFF (non-worker) TEST login, and a worker being blocked. Needs TS_EMAIL / TS_PW too.
source "$(dirname "$0")/lib.sh"
echo "Task 8 live: admin console"
S=$(wjwt "$TS_EMAIL" "$TS_PW"); J1=$(wjwt "$TW1_EMAIL" "$TW1_PW")
ID=$(new_job "TEST Worker" '{"customer_name":"TEST LiveAdmin"}')
WID=$(worker_id "TEST Worker")
svc POST job_revisions "{\"booking_id\":\"$ID\",\"worker_id\":\"$WID\",\"kind\":\"repriced\",\"item_key\":\"addon:oven\",\"item_label\":\"Oven\",\"standard_price\":50,\"charged_price\":30,\"price_effect\":-20,\"note\":\"live admin check note\",\"flagged\":true,\"workiz_sync\":\"ok\"}" >/dev/null
SP=${TMPDIR:-/tmp}; cd "$(dirname "$0")/../.."
OUT=/private/tmp/claude-501/s/129763815612/scratchpad
python3 scripts/make_preview.py admin.html - $OUT/pv_live8.html --test scripts/tests/admin_task8_live.js --run --token "$S" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "staff page checks" || bad "staff page checks" "see above"
check "db: revision marked reviewed by the staff login" "$TS_EMAIL" "$(svc GET "job_revisions?booking_id=eq.$ID&select=reviewed_by" | jq -r '.[0].reviewed_by')"
python3 scripts/make_preview.py admin.html - $OUT/pv_live8b.html --test scripts/tests/admin_task8_live_blocked.js --run --token "$J1" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "worker blocked page checks" || bad "worker blocked page checks" "see above"
# the database itself refuses a worker the revisions of OTHERS and any update of them
check "db: worker cannot mark a revision reviewed" 0 "$(wrest "$J1" PATCH "job_revisions?booking_id=eq.$ID" '{"reviewed_at":"2020-01-01T00:00:00Z"}' | jq 'if type=="array" then length else 0 end')"
check "db: worker cannot change a pay rate" 0 "$(wrest "$J1" PATCH "workers?id=eq.$WID" '{"hourly_rate":99}' | jq 'if type=="array" then length else 0 end')"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
