-- Self-learning service areas (Workiz-independent).
-- service_areas  : the regions WE define (e.g. "Lakewood").
-- area_city_rules: the learned map of (city,state) -> area, so once a city is
--                  assigned it auto-sorts forever.
-- bookings.area_id: the resolved area for a job (nullable; filled by the app).
-- Staff-only, like payments; workers never touch these.

create table if not exists service_areas (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists area_city_rules (
  id         uuid primary key default gen_random_uuid(),
  city       text not null,
  state      text,
  area_id    uuid not null references service_areas(id) on delete cascade,
  created_at timestamptz not null default now()
);
-- One city (per state) maps to exactly one area. Case-insensitive uniqueness.
create unique index if not exists area_city_rules_city_state_uniq
  on area_city_rules (lower(trim(city)), lower(trim(coalesce(state,''))));

alter table bookings add column if not exists area_id uuid references service_areas(id) on delete set null;
create index if not exists bookings_area_idx on bookings (area_id);

-- RLS: staff read/write, workers no access (mirror the payments policy style).
alter table service_areas   enable row level security;
alter table area_city_rules enable row level security;

drop policy if exists "staff read areas"   on service_areas;
drop policy if exists "staff write areas i" on service_areas;
drop policy if exists "staff write areas u" on service_areas;
drop policy if exists "staff write areas d" on service_areas;
create policy "staff read areas"   on service_areas for select to authenticated using      ( not public.is_worker() );
create policy "staff write areas i" on service_areas for insert to authenticated with check  ( not public.is_worker() );
create policy "staff write areas u" on service_areas for update to authenticated using       ( not public.is_worker() );
create policy "staff write areas d" on service_areas for delete to authenticated using       ( not public.is_worker() );

drop policy if exists "staff read rules"   on area_city_rules;
drop policy if exists "staff write rules i" on area_city_rules;
drop policy if exists "staff write rules u" on area_city_rules;
drop policy if exists "staff write rules d" on area_city_rules;
create policy "staff read rules"   on area_city_rules for select to authenticated using      ( not public.is_worker() );
create policy "staff write rules i" on area_city_rules for insert to authenticated with check  ( not public.is_worker() );
create policy "staff write rules u" on area_city_rules for update to authenticated using       ( not public.is_worker() );
create policy "staff write rules d" on area_city_rules for delete to authenticated using       ( not public.is_worker() );
