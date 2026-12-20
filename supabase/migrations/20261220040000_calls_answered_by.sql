-- Who answered / placed a call, shown in the call log.
-- answered_by_name is what the dashboard displays; answered_by_email/_how are
-- kept for reference. Filled by voice-dial-result (inbound) and voice-click2call
-- (outbound).
alter table calls add column if not exists answered_by_email text;
alter table calls add column if not exists answered_by_name  text;
alter table calls add column if not exists answered_how       text;  -- 'browser' | 'cell'
