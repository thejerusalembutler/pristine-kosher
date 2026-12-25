#!/usr/bin/env bash
# Task 2: regression guard — push-job still creates 4 priced line items, none unmapped.
source "$(dirname "$0")/lib.sh"
echo "Task 2: push-job regression (catalog refactor)"
ID=$(new_job "TEST Worker" '{"customer_name":"TEST CatalogCheck"}'); echo "  test booking: $ID"
R=$(fn "$SB_ANON" workiz-push-job "{\"booking_id\":\"$ID\"}")
echo "  response: $R"
check "line items count" 4 "$(echo "$R" | jq -r '.lineItems.count')"
check "line items ok" true "$(echo "$R" | jq -r '.lineItems.ok')"
check "unmapped empty" "[]" "$(echo "$R" | jq -c '.unmapped')"
echo "  workiz job: $(echo "$R" | jq -r .workiz_job_id)  (TEST job; removed at cleanup)"
summary
