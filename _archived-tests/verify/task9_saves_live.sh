#!/usr/bin/env bash
# Live: the dashboard really saves assign + confirm when signed in as staff.
source "$(dirname "$0")/lib.sh"
echo "Dashboard saves (live)"
S=$(wjwt "$TS_EMAIL" "$TS_PW")
ID=$(new_job "TEST Worker" '{"customer_name":"TEST SaveFix","assigned_worker_id":null,"status":"new"}')
cd "$(dirname "$0")/../.."
python3 scripts/make_preview.py dashboard.html - /private/tmp/claude-501/s/129763815612/scratchpad/pv_live9s.html --test scripts/tests/dashboard_saves_live.js --run --token "$S" | sed 's/^/  /'
[ ${PIPESTATUS[0]} -eq 0 ] && ok "dashboard page checks" || bad "dashboard page checks" "see above"
check "db: worker assigned" "$(worker_id 'TEST Worker')" "$(bk $ID assigned_worker_id)"
check "db: status confirmed" confirmed "$(bk $ID status)"
svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
