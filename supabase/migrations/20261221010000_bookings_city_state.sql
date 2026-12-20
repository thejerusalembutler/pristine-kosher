-- The service-areas feature reads bookings.city / bookings.state, but those
-- columns only existed on `customers`, not `bookings`. Without them the admin
-- page's bookings query 400s. Add them (nullable; filled by new bookings).
alter table bookings add column if not exists city  text;
alter table bookings add column if not exists state text;
