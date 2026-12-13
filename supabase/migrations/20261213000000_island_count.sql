-- Multiple islands: store how many islands of the chosen size a booking has.
-- Backward-compatible: existing bookings have NULL here; app/catalog treat an
-- island with no count as 1.
alter table bookings add column if not exists island_count integer;
