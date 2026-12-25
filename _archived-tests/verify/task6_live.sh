#!/usr/bin/env bash
# Task 6 live: real page + real backend, TEST worker files a TEST job; then check the database.
source "$(dirname "$0")/lib.sh"
echo "Task 6 live: worker page files a real TEST job"
J1=$(wjwt "$TW1_EMAIL" "$TW1_PW")
ID=$(new_job "TEST Worker" '{"customer_name":"TEST LivePage"}')
cd "$(dirname "$0")/../.."
python3 scripts/make_preview.py worker.html - /tmp/pv_live.html --test scripts/tests/worker_task6_live.js --run --token "$J1" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "page checks" || bad "page checks" "see above"
check "db: filed_at set" true "$([ "$(bk $ID filed_at)" != null ] && echo true || echo false)"
checkn "db: pay_total 36.25" 36.25 "$(bk $ID pay_total)"
checkn "db: cash_collected 275" 275 "$(bk $ID cash_collected)"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
