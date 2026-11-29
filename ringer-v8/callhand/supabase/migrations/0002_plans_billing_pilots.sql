-- Plans, usage tracking, Stripe billing, pilot signups and the public demo line.

-- ---------- Plans & billing on companies ----------
alter table companies
  add column if not exists plan text not null default 'pro' check (plan in ('starter','pro','crew')),
  add column if not exists stripe_subscription_id text,
  -- Start of the current usage period. Stripe keeps it in sync once a shop subscribes;
  -- before that (trial/pilot) it's the signup date and rolls monthly in code.
  add column if not exists current_period_start timestamptz not null default now(),
  add column if not exists is_demo boolean not null default false;

-- 'pilot' = free pilot you set by hand; 'trialing'/'active'/'past_due'/'canceled' come from Stripe.
alter table companies drop constraint if exists companies_subscription_status_check;
alter table companies
  add constraint companies_subscription_status_check
  check (subscription_status in ('pilot','trialing','active','past_due','canceled','incomplete','unpaid','paused'));

-- Shop owners may edit their details but never their own plan, billing or phone routing.
-- (RLS decides WHICH rows they can update; these grants decide WHICH columns.)
revoke update on companies from authenticated;
grant update (name, service_area, owner_phone, oncall_phone, reply_from_name, business_hours, timezone)
  on companies to authenticated;

-- One row per usage alert sent, so each threshold texts the owner once per period.
create table if not exists usage_alerts (
  company_id uuid not null references companies(id) on delete cascade,
  period_start timestamptz not null,
  level int not null,                -- percent of included minutes: 80, 100, 150
  sent_at timestamptz not null default now(),
  primary key (company_id, period_start, level)
);
alter table usage_alerts enable row level security;
create policy "members read usage alerts" on usage_alerts for select using (is_member(company_id));

-- Overage minutes already reported to Stripe this period (so we only report the difference).
create table if not exists usage_reports (
  company_id uuid not null references companies(id) on delete cascade,
  period_start timestamptz not null,
  overage_minutes_reported int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (company_id, period_start)
);
alter table usage_reports enable row level security;

-- ---------- Pilot signups from the website ----------
create table if not exists pilot_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  shop_name text not null,
  phone text not null,
  email text not null,
  city text,
  trucks text,
  missed_calls_now text,              -- how they handle missed calls today
  consent_to_contact boolean not null default false,
  status text not null default 'new' check (status in ('new','contacted','pilot','declined')),
  notes text,
  source text default 'website',
  created_at timestamptz not null default now()
);
-- Only the service role (server code) reads/writes these; no public policies on purpose.
alter table pilot_requests enable row level security;

-- ---------- Demo line ----------
-- A fake shop that the public demo number answers for. Bookings go nowhere real:
-- set owner_phone/oncall_phone to YOUR mobile so you see what a shop would see.
insert into companies (name, slug, trade_pack, service_area, ai_phone_number, owner_phone, oncall_phone, reply_from_name, plan, subscription_status, is_demo)
values ('Maple Leaf Plumbing (demo)', 'demo', 'plumbing', 'Toronto, Brampton, Mississauga', '+10000000000', null, null, 'Maple Leaf Plumbing', 'pro', 'pilot', true)
on conflict (slug) do nothing;
-- After buying the demo number in Vapi:
--   update companies set ai_phone_number = '+1416XXXXXXX', owner_phone = '+1YOURCELL', oncall_phone = '+1YOURCELL' where slug = 'demo';
