-- Ringer V1 schema: multi-tenant AI front office for trade shops.
-- Every tenant row carries company_id; RLS limits users to companies they belong to.
-- Webhooks (voice, email) use the service-role key and bypass RLS.

create extension if not exists "pgcrypto";

-- ---------- Tenancy ----------
create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,                       -- used in the inbound email address
  trade_pack text not null default 'plumbing',     -- id of a file in /trade-packs
  timezone text not null default 'America/Toronto',
  service_area text,                               -- free text, e.g. "Brampton, Mississauga, Etobicoke"
  -- { "mon": ["08:00","17:00"], ..., "sun": null }
  business_hours jsonb not null default '{"mon":["08:00","17:00"],"tue":["08:00","17:00"],"wed":["08:00","17:00"],"thu":["08:00","17:00"],"fri":["08:00","17:00"],"sat":null,"sun":null}',
  ai_phone_number text unique,                     -- E.164 number Vapi answers; shop forwards to it
  owner_phone text,                                -- gets summaries of every call/email
  oncall_phone text,                               -- gets emergency alerts + live transfers
  reply_from_name text,                            -- display name on AI email replies
  stripe_customer_id text,
  subscription_status text default 'trialing',
  created_at timestamptz not null default now()
);

create table company_members (
  company_id uuid not null references companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','dispatcher')),
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table workers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  phone text not null,                             -- receives SMS job cards
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Customers & jobs ----------
create table customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text,
  phone text,
  email text,
  created_at timestamptz not null default now()
);
create index on customers (company_id, phone);
create index on customers (company_id, email);

create table jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  customer_id uuid references customers(id) on delete set null,
  worker_id uuid references workers(id) on delete set null,
  source text not null check (source in ('call','email','manual')),
  status text not null default 'new' check (status in ('new','scheduled','dispatched','done','cancelled')),
  urgency text not null check (urgency in ('emergency','urgent','routine')),
  job_type text,                                   -- trade-pack job type id
  summary text not null,
  address text,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  interim_advice_given text,
  created_at timestamptz not null default now()
);
create index on jobs (company_id, scheduled_start);
create index on jobs (company_id, status);

-- ---------- Channels ----------
create table calls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  vapi_call_id text unique,
  from_number text,
  job_id uuid references jobs(id) on delete set null,
  summary text,
  transcript text,
  recording_url text,
  ended_reason text,
  duration_seconds int,
  created_at timestamptz not null default now()
);

create table email_threads (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  customer_id uuid references customers(id) on delete set null,
  job_id uuid references jobs(id) on delete set null,
  subject text,
  status text not null default 'open' check (status in ('open','booked','closed','needs_human')),
  offered_slots jsonb not null default '[]',       -- ISO start times last offered to the customer
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table email_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references email_threads(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  from_email text,
  to_email text,
  subject text,
  body text not null,
  provider_message_id text,
  created_at timestamptz not null default now()
);

-- ---------- RLS ----------
create or replace function is_member(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from company_members m where m.company_id = cid and m.user_id = auth.uid());
$$;

alter table companies enable row level security;
alter table company_members enable row level security;
alter table workers enable row level security;
alter table customers enable row level security;
alter table jobs enable row level security;
alter table calls enable row level security;
alter table email_threads enable row level security;
alter table email_messages enable row level security;

create policy "members read company" on companies for select using (is_member(id));
create policy "members update company" on companies for update using (is_member(id));

create policy "read own memberships" on company_members for select using (user_id = auth.uid());

create policy "members all workers" on workers for all using (is_member(company_id)) with check (is_member(company_id));
create policy "members all customers" on customers for all using (is_member(company_id)) with check (is_member(company_id));
create policy "members all jobs" on jobs for all using (is_member(company_id)) with check (is_member(company_id));
create policy "members read calls" on calls for select using (is_member(company_id));
create policy "members read threads" on email_threads for select using (is_member(company_id));
create policy "members update threads" on email_threads for update using (is_member(company_id));
create policy "members read messages" on email_messages for select using (is_member(company_id));

-- Company creation goes through this function so the creator becomes owner atomically.
create or replace function create_company(p_name text, p_slug text, p_trade_pack text, p_owner_phone text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into companies (name, slug, trade_pack, owner_phone, oncall_phone, reply_from_name)
  values (p_name, p_slug, p_trade_pack, p_owner_phone, p_owner_phone, p_name)
  returning id into cid;
  insert into company_members (company_id, user_id, role) values (cid, auth.uid(), 'owner');
  return cid;
end $$;
