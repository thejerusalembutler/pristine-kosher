#!/usr/bin/env bash
# Task 4: job-revise (remove / add / reprice with notes)
source "$(dirname "$0")/lib.sh"
echo "Task 4: job-revise"
J1=$(wjwt "$TW1_EMAIL" "$TW1_PW"); J2=$(wjwt "$TW2_EMAIL" "$TW2_PW")
ID=$(new_job "TEST Worker" '{"customer_name":"TEST Revise"}'); echo "  test booking: $ID (estimate 375, deposit 100 -> owed 275)"
rev(){ fnr "$1" job-revise "$2"; }

rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"customer did not want it\"}"
check "remove stovetop ok" true "$(echo "$R" | jq -r .ok)"
checkn "owed drops by 50 (275 -> 225)" 225 "$(echo "$R" | jq -r .owed)"
checkn "adjustment -50" -50 "$(echo "$R" | jq -r .adjustment)"
check "one revision logged" 1 "$(svc GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"
check "removal not flagged" false "$(echo "$R" | jq -r .flagged)"
checkn "booking.adjustment stored" -50 "$(bk $ID adjustment)"

rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:oven\",\"note\":\"   \"}"
check "empty note -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:microwave\",\"charged_price\":-5,\"note\":\"x\"}"
check "negative price -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:microwave\",\"charged_price\":\"abc\",\"note\":\"x\"}"
check "non-numeric price -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:microwave\",\"charged_price\":99999,\"note\":\"x\"}"
check "absurd price -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"again\"}"
check "remove stovetop twice -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:oven\",\"note\":\"dup\"}"
check "add an item already on the job -> 400" 400 "$FN_CODE"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:lomi\",\"note\":\"not on job\"}"
check "remove item not on job -> 400" 400 "$FN_CODE"
rev "$J2" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:oven\",\"note\":\"not mine\"}"
check "other worker's job -> 403" 403 "$FN_CODE"
rev "bogus" "{\"booking_id\":\"$ID\",\"kind\":\"removed\",\"item_key\":\"addon:oven\",\"note\":\"x\"}"
check "bad login -> 401" 401 "$FN_CODE"
check "still only 1 revision after bad calls" 1 "$(svc GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"

# add at standard price -> not flagged; at custom price -> flagged
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:microwave\",\"note\":\"customer asked\"}"
check "add microwave std price ok" true "$(echo "$R" | jq -r .ok)"; check "std price not flagged" false "$(echo "$R" | jq -r .flagged)"
checkn "owed 225 + 25 = 250" 250 "$(echo "$R" | jq -r .owed)"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"added\",\"item_key\":\"addon:warming\",\"charged_price\":30,\"note\":\"small discount\"}"
check "non-standard added price flagged" true "$(echo "$R" | jq -r .flagged)"
checkn "owed 250 + 30 = 280" 280 "$(echo "$R" | jq -r .owed)"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"repriced\",\"item_key\":\"addon:oven\",\"charged_price\":5,\"note\":\"discount\"}"
check "reprice flagged" true "$(echo "$R" | jq -r .flagged)"
checkn "owed 280 - 5 = 275" 275 "$(echo "$R" | jq -r .owed)"
rev "$J1" "{\"booking_id\":\"$ID\",\"kind\":\"repriced\",\"item_key\":\"addon:oven\",\"charged_price\":5,\"note\":\"same\"}"
check "reprice to same price -> 400" 400 "$FN_CODE"
check "4 revisions logged" 4 "$(svc GET "job_revisions?booking_id=eq.$ID&select=id" | jq length)"
check "3 flagged-or-not breakdown (2 flagged)" 2 "$(svc GET "job_revisions?booking_id=eq.$ID&flagged=eq.true&select=id" | jq length)"

# refund edge: remove everything big so total < deposit 100
ID2=$(new_job "TEST Worker" '{"customer_name":"TEST Refund"}')
for k in counters:standard island:large addon:stovetop; do rev "$J1" "{\"booking_id\":\"$ID2\",\"kind\":\"removed\",\"item_key\":\"$k\",\"note\":\"gone\"}" >/dev/null; done
rev "$J1" "{\"booking_id\":\"$ID2\",\"kind\":\"removed\",\"item_key\":\"addon:oven\",\"note\":\"all removed\"}"
# total now 375-265-50-50-10 = 0 -> paid 100 -> refund 100, owed 0
checkn "refundDue = 100 when total below deposit" 100 "$(echo "$R" | jq -r .refundDue)"
checkn "owed never negative (0)" 0 "$(echo "$R" | jq -r .owed)"
check "no automatic refund recorded" "null" "$(bk $ID2 balance_charged | sed 's/^0$/null/;s/^0\.00$/null/')"

# Workiz sync: revisions on a pushed job update Workiz and record sync status
ID3=$(new_job "TEST Worker" '{"customer_name":"TEST ReviseWorkiz"}')
PJ=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$ID3\"}"); WJ=$(echo "$PJ" | jq -r .workiz_job_id); echo "  workiz job $WJ"
rev "$J1" "{\"booking_id\":\"$ID3\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"skipped\"}"
check "workiz sync ok on removal" ok "$(echo "$R" | jq -r .workiz_sync)"
sleep 4
S=$(curl -s "$SB_URL/functions/v1/workiz-list-items?jobId=$WJ" -H "Authorization: Bearer $SB_ANON" -H "apikey: $SB_ANON")
check "Workiz no longer has Stovetop" 0 "$(echo "$S" | jq '[.lineItems[]|select(.name=="Stovetop")]|length')"
checkn "Workiz amountDue = 325" 325 "$(echo "$S" | jq -r .amountDue)"
rev "$J1" "{\"booking_id\":\"$ID3\",\"kind\":\"repriced\",\"item_key\":\"addon:oven\",\"charged_price\":4,\"note\":\"disc\"}"
rev "$J1" "{\"booking_id\":\"$ID3\",\"kind\":\"added\",\"item_key\":\"addon:lomi\",\"note\":\"extra\"}"
sleep 4
S=$(curl -s "$SB_URL/functions/v1/workiz-list-items?jobId=$WJ" -H "Authorization: Bearer $SB_ANON" -H "apikey: $SB_ANON")
check "Workiz has Lomi" 1 "$(echo "$S" | jq '[.lineItems[]|select(.name=="Lomi cooktop mat")]|length')"
checkn "Workiz Oven repriced to 4" 4 "$(echo "$S" | jq -r '[.lineItems[]|select(.name=="Oven")][0].price')"
checkn "Workiz amountDue = 325-6+65 = 384" 384 "$(echo "$S" | jq -r .amountDue)"

# Workiz unreachable -> revision still saved, sync marked error
ID4=$(new_job "TEST Worker" "{\"customer_name\":\"TEST ReviseNoWorkiz\",\"workiz_job_id\":\"JOB-DOESNOTEXIST-$RANDOM$RANDOM\"}")
rev "$J1" "{\"booking_id\":\"$ID4\",\"kind\":\"removed\",\"item_key\":\"addon:stovetop\",\"note\":\"workiz down\"}"
check "ok:true even if Workiz fails" true "$(echo "$R" | jq -r .ok)"
check "workiz_sync = error reported" error "$(echo "$R" | jq -r .workiz_sync)"
check "revision row marked error" error "$(svc GET "job_revisions?booking_id=eq.$ID4&select=workiz_sync" | jq -r '.[0].workiz_sync')"

summary
