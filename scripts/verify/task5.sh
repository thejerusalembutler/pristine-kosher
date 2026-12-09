#!/usr/bin/env bash
# Task 5: shared finalizeIfPaid regression + job-file (file / undo)
source "$(dirname "$0")/lib.sh"
echo "Task 5: finalize regression + job-file"
J1=$(wjwt "$TW1_EMAIL" "$TW1_PW"); J2=$(wjwt "$TW2_EMAIL" "$TW2_PW")
WID=$(worker_id "TEST Worker")
file(){ fnr "$1" job-file "$2"; }
earned(){ svc GET "bookings?assigned_worker_id=eq.$WID&filed_at=not.is.null&select=pay_total" | jq '[.[].pay_total|tonumber]|add // 0'; }
wstatus(){ curl -s "$SB_URL/functions/v1/workiz-list-items?jobId=$1" -H "Authorization: Bearer $SB_ANON" -H "apikey: $SB_ANON" | jq -r .status; }
wait_status(){ for i in 1 2 3 4 5 6 7 8; do s=$(wstatus "$1"); [ "$s" = "$2" ] && break; sleep 4; done; echo "$s"; }
# form JSON builder: form KITCHEN DRIVE GAS TOLLS CASH METHOD ITEMS_JSON
form(){ echo "{\"items_done\":$7,\"kitchen_min\":$1,\"drive_min\":$2,\"gas\":$3,\"tolls\":$4,\"cash_received\":$5,\"pay_method\":\"$6\",\"worker_notes\":\"test\"}"; }
ALL='["counters:standard","island:large","addon:stovetop","addon:oven"]'
svc PATCH "workers?id=eq.$WID" '{"hourly_rate":30,"drive_rate":25}' >/dev/null

echo "-- A. regression: finalizeIfPaid still takes a fully-paid job to Done in Workiz"
IDA=$(new_job "TEST Worker" '{"customer_name":"TEST FinalizeRegression"}')
WJA=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$IDA\"}" | jq -r .workiz_job_id)
fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$IDA\",\"event\":\"deposit\",\"amount\":100}" >/dev/null
RA=$(fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$IDA\",\"event\":\"offline\",\"amount\":275,\"method\":\"zelle\"}")
svc PATCH "bookings?id=eq.$IDA" '{"offline_paid":275}' >/dev/null   # (dashboard normally records this)
RA=$(fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$IDA\",\"event\":\"offline\",\"amount\":275,\"method\":\"zelle\"}")
check "workiz job Done after paid in full" Done "$(wait_status $WJA Done)"
check "app status done" done "$(bk $IDA status)"

echo "-- B. filing"
ID=$(new_job "TEST Worker" '{"customer_name":"TEST FileMain"}')
BEFORE=$(earned)
file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"file\",\"form\":$(form 60 15 10 5 275 cash "$ALL")}"
check "file ok" true "$(echo "$R" | jq -r .ok)"
checkn "payTotal 36.25 (gas/tolls sent by an old page are ignored)" 36.25 "$(echo "$R" | jq -r .pay.payTotal)"
checkn "payKitchen 30" 30 "$(echo "$R" | jq -r .pay.payKitchen)"
checkn "payDrive 6.25" 6.25 "$(echo "$R" | jq -r .pay.payDrive)"
checkn "earnedTotal rose by exactly 36.25" "$(echo "$BEFORE + 36.25" | bc)" "$(echo "$R" | jq -r .earnedTotal)"
check "filed_at set" true "$([ "$(bk $ID filed_at)" != null ] && echo true || echo false)"
checkn "rate_kitchen_used 30" 30 "$(bk $ID rate_kitchen_used)"
checkn "rate_drive_used 25" 25 "$(bk $ID rate_drive_used)"
checkn "gas ignored (stored 0)" 0 "$(bk $ID gas)"
checkn "tolls ignored (stored 0)" 0 "$(bk $ID tolls)"
checkn "cash_collected stored" 275 "$(bk $ID cash_collected)"
check "completed true" true "$(bk $ID completed)"
check "paid_in_full true (275+100 >= 375)" true "$(bk $ID paid_in_full)"

file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"file\",\"form\":$(form 60 15 10 5 275 cash "$ALL")}"
check "filing again -> alreadyFiled" true "$(echo "$R" | jq -r .alreadyFiled)"
checkn "earnedTotal unchanged on re-file" "$(echo "$BEFORE + 36.25" | bc)" "$(echo "$R" | jq -r .earnedTotal)"

echo "-- C. rate change must not change a filed job"
svc PATCH "workers?id=eq.$WID" '{"hourly_rate":40,"drive_rate":35}' >/dev/null
checkn "pay_total unchanged after rate change" 36.25 "$(bk $ID pay_total)"
svc PATCH "workers?id=eq.$WID" '{"hourly_rate":30,"drive_rate":25}' >/dev/null

echo "-- D. undo"
file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"undo\"}"
check "undo ok" true "$(echo "$R" | jq -r .ok)"
checkn "earnedTotal back to before" "$BEFORE" "$(echo "$R" | jq -r .earnedTotal)"
check "filed_at cleared" null "$(bk $ID filed_at)"
check "pay_total cleared" null "$(bk $ID pay_total)"
check "completed false" false "$(bk $ID completed)"

echo "-- D2. undo then re-file: earlier cash is not double counted"
file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"file\",\"form\":$(form 60 15 10 5 100 cash "$ALL")}"
check "re-file with too little cash (earlier 275 must not count) -> 400" 400 "$FN_CODE"
file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"file\",\"form\":$(form 60 15 10 5 275 cash "$ALL")}"
check "re-file with enough cash ok" true "$(echo "$R" | jq -r .ok)"
file "$J1" "{\"booking_id\":\"$ID\",\"action\":\"undo\"}"

echo "-- E. incomplete forms stay open"
ID2=$(new_job "TEST Worker" '{"customer_name":"TEST FileMissing"}')
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":$(form 0 15 0 0 275 cash "$ALL")}"
check "missing kitchen -> 400" 400 "$FN_CODE"
check "missing lists kitchen_min" true "$(echo "$R" | jq '.missing|index("kitchen_min")!=null')"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":$(form 60 15 0 0 275 cash '["counters:standard"]')}"
check "items not all done -> missing items_done" true "$(echo "$R" | jq '.missing|index("items_done")!=null')"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":$(form 60 15 0 0 100 cash "$ALL")}"
check "cash too low -> missing cash_received" true "$(echo "$R" | jq '.missing|index("cash_received")!=null')"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":{\"items_done\":$ALL,\"kitchen_min\":60,\"drive_min\":15,\"gas\":0,\"tolls\":0,\"cash_received\":275}}"
check "no pay_method -> missing pay_method" true "$(echo "$R" | jq '.missing|index("pay_method")!=null')"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":$(form 60 -3 0 0 275 cash "$ALL")}"
check "negative drive -> missing drive_min" true "$(echo "$R" | jq '.missing|index("drive_min")!=null')"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":{\"items_done\":$ALL,\"kitchen_min\":60,\"drive_min\":15,\"gas\":\"abc\",\"tolls\":\"xyz\",\"cash_received\":100,\"pay_method\":\"cash\"}}"
check "garbage gas/tolls never block: only the short cash is reported" '["cash_received"]' "$(echo "$R" | jq -c '.missing')"
check "still not filed" null "$(bk $ID2 filed_at)"
checkn "earnedTotal unchanged by rejected files" "$BEFORE" "$(earned)"

echo "-- F. 'Didn't pay yet' still files and pays"
file "$J1" "{\"booking_id\":\"$ID2\",\"action\":\"file\",\"form\":$(form 90 20 0 0 0 unpaid "$ALL")}"
check "unpaid file ok" true "$(echo "$R" | jq -r .ok)"
checkn "pay = 45 + 8.33" 53.33 "$(echo "$R" | jq -r .pay.payTotal)"
check "paid_in_full false" false "$(bk $ID2 paid_in_full)"

echo "-- G. another worker's job"
ID3=$(new_job "TEST Worker" '{"customer_name":"TEST FileOther"}')
file "$J2" "{\"booking_id\":\"$ID3\",\"action\":\"file\",\"form\":$(form 60 15 0 0 275 cash "$ALL")}"
check "other worker -> 403" 403 "$FN_CODE"
file "$J2" "{\"booking_id\":\"$ID3\",\"action\":\"undo\"}"
check "other worker undo -> 403" 403 "$FN_CODE"
check "not filed" null "$(bk $ID3 filed_at)"

echo "-- H. double-click: two simultaneous files add pay once"
ID4=$(new_job "TEST Worker" '{"customer_name":"TEST FileRace"}')
B4=$(earned)
BODY="{\"booking_id\":\"$ID4\",\"action\":\"file\",\"form\":$(form 60 15 10 5 275 cash "$ALL")}"
( fn "$J1" job-file "$BODY" >/dev/null ) & ( fn "$J1" job-file "$BODY" >/dev/null ) & wait
checkn "earned rose once (36.25)" "$(echo "$B4 + 36.25" | bc)" "$(earned)"

echo "-- I. revision + filing + Workiz: removal lowers total, cash completes it, job goes Done"
ID5=$(new_job "TEST Worker" '{"customer_name":"TEST FileWorkiz"}')
WJ5=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$ID5\"}" | jq -r .workiz_job_id)
fn "$SB_ANON" workiz-push-payment "{\"booking_id\":\"$ID5\",\"event\":\"deposit\",\"amount\":100}" >/dev/null
fnr "$J1" job-revise "{\"booking_id\":\"$ID5\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"skipped\"}"
check "revise ok" true "$(echo "$R" | jq -r .ok)"
file "$J1" "{\"booking_id\":\"$ID5\",\"action\":\"file\",\"form\":$(form 60 15 0 0 225 cash '["counters:standard","island:large","addon:oven"]')}"
check "file ok (stovetop excluded)" true "$(echo "$R" | jq -r .ok)"
check "workiz job Done after filing with cash" Done "$(wait_status $WJ5 Done)"
check "app status done" done "$(bk $ID5 status)"

summary
