#!/usr/bin/env bash
# Task 7 live: real page + real backend; TEST worker removes the stovetop with a note.
source "$(dirname "$0")/lib.sh"
echo "Task 7 live: worker page revision"
J1=$(wjwt "$TW1_EMAIL" "$TW1_PW")
ID=$(new_job "TEST Worker" '{"customer_name":"TEST LiveRevise"}')
cd "$(dirname "$0")/../.."
python3 scripts/make_preview.py worker.html - /tmp/pv_live7.html --test scripts/tests/worker_task7_live.js --run --token "$J1" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "page checks" || bad "page checks" "see above"
checkn "db: adjustment -50" -50 "$(bk $ID adjustment)"
check "db: one revision logged" 1 "$(svc GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"
check "db: note saved" "customer did not want the stovetop" "$(svc GET "job_revisions?booking_id=eq.$ID&select=note" | jq -r '.[0].note')"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
