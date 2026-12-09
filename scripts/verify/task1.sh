#!/usr/bin/env bash
# Task 1: workers must not be able to edit protected booking columns; allowed ones still work; staff/service can write all.
source "$(dirname "$0")/lib.sh"
echo "Task 1: worker-column protection"
JWT=$(wjwt "$TW1_EMAIL" "$TW1_PW"); [ -n "$JWT" ] && [ "$JWT" != null ] || { echo "no worker JWT"; exit 2; }
ID=$(new_job "TEST Worker"); echo "  test booking: $ID"

# (a)(b) protected columns: after the attempt, the stored value must be unchanged
try_block(){ # col jsonval  originalExpected
  wrest "$JWT" PATCH "bookings?id=eq.$ID" "{\"$1\":$2}" >/dev/null
  if [ "$3" = null ] || ! [[ "$3" =~ ^[0-9.-]+$ ]]; then check "worker cannot change $1" "$3" "$(bk $ID $1)"; else checkn "worker cannot change $1" "$3" "$(bk $ID $1)"; fi; }
try_block pay_total 999 null
try_block estimate 1 375
try_block paid_in_full true false
try_block filed_at '"2026-01-01T00:00:00Z"' null
try_block adjustment -100 0
try_block gas 5 0
try_block cash_collected 500 0
try_block status '"done"' confirmed

# (c) allowed
wrest "$JWT" PATCH "bookings?id=eq.$ID" '{"arrival_status":"on_time"}' >/dev/null
check "worker CAN set arrival_status" "on_time" "$(bk $ID arrival_status)"

# (d) service role can write protected columns
svc PATCH "bookings?id=eq.$ID" '{"pay_total":12.5,"gas":3,"adjustment":-5}' >/dev/null
checkn "service role can write pay_total" "12.5" "$(bk $ID pay_total)"
checkn "service role can write adjustment" "-5" "$(bk $ID adjustment)"

# revisions: a worker sees only revisions on their OWN jobs, and cannot edit any
WID1=$(worker_id "TEST Worker")
svc POST job_revisions "{\"booking_id\":\"$ID\",\"worker_id\":\"$WID1\",\"kind\":\"removed\",\"item_key\":\"addon:oven\",\"item_label\":\"Oven\",\"price_effect\":-10,\"note\":\"t1\"}" >/dev/null
JWT2=$(wjwt "$TW2_EMAIL" "$TW2_PW")
check "owner worker sees own revision" 1 "$(wrest "$JWT" GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"
check "other worker sees none of it" 0 "$(wrest "$JWT2" GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"
wrest "$JWT" PATCH "job_revisions?booking_id=eq.$ID" '{"reviewed_at":"2026-01-01T00:00:00Z"}' >/dev/null
check "worker cannot mark a revision reviewed" null "$(svc GET "job_revisions?booking_id=eq.$ID&select=reviewed_at" | jq -r '.[0].reviewed_at')"

# workers must not be able to raise their own pay rate
WID=$(worker_id "TEST Worker")
wrest "$JWT" PATCH "workers?id=eq.$WID" '{"hourly_rate":999,"drive_rate":999}' >/dev/null
checkn "worker cannot change own hourly_rate" 30 "$(svc GET "workers?id=eq.$WID&select=hourly_rate" | jq -r '.[0].hourly_rate')"
checkn "worker cannot change own drive_rate" 25 "$(svc GET "workers?id=eq.$WID&select=drive_rate" | jq -r '.[0].drive_rate')"

svc DELETE "bookings?id=eq.$ID" >/dev/null
summary
