-- Customer directory: tie imported customers to their stable Workiz client id
-- (so re-imports update instead of duplicating), store last-year orders with
-- line items, and track the Stripe invoice emailed for a phone booking.

-- 1) Stable Workiz client id on the existing customers table, unique when present.
alter table customers add column if not exists workiz_client_id text;
create unique index if not exists customers_workiz_client_id_key
  on customers (workiz_client_id) where workiz_client_id is not null;

-- 2) Invoice tracking on bookings (used by stripe-pay email_invoice action).
alter table bookings add column if not exists stripe_invoice_id text;
alter table bookings add column if not exists hosted_invoice_url text;

-- 3) Last-year orders pulled from Workiz jobs. Private — staff read only.
create table if not exists customer_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete set null,
  workiz_job_id text unique,
  scheduled timestamptz,
  total numeric,
  line_items jsonb,          -- [{ name, quantity, price }]
  season text,
  created_at timestamptz default now()
);
alter table customer_orders enable row level security;
create policy "staff read customer_orders" on customer_orders
  for select to authenticated using ( not public.is_worker() );
