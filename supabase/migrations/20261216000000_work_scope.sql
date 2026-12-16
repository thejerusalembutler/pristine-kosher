-- Free-text "work to do" / scope for a job. Lets staff spell out what needs
-- doing on any job — especially jobs imported from Workiz, which carry no
-- structured items (base/size/addons are null for those). It does NOT replace
-- the structured item fields; it is shown IN ADDITION to them. When present it
-- is treated as the authoritative to-do list in the worker SMS; the structured
-- items (if any) are still shown too, clearly labeled, so nothing is hidden.
alter table bookings add column if not exists work_scope text;
