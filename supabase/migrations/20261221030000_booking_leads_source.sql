-- Leads can come from two places:
--   'website' : abandoned booking-form carts (captured automatically)
--   'phone'   : a secretary saving someone who called but didn't finish /
--               said they'd get back to us (added manually in admin)
-- follow_up_note: free-text the secretary writes (e.g. "call back Tuesday").

alter table booking_leads add column if not exists source         text not null default 'website';
alter table booking_leads add column if not exists follow_up_note text;

create index if not exists booking_leads_source_idx on booking_leads (source, status, created_at desc);
