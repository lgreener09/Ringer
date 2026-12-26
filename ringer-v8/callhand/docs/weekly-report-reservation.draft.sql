-- DRAFT ONLY - apply before the weekly-report route; no external sends.
-- Backend-only reservation with no message body, phone number or caller data.
create table public.weekly_report_deliveries (
  company_id uuid not null references public.companies(id) on delete cascade,
  period_start date not null check (extract(isodow from period_start) = 1),
  state text not null default 'sending' check (state in ('sending','accepted','failed','unknown')),
  provider_sid text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (company_id, period_start),
  check ((state = 'sending' and finished_at is null and provider_sid is null)
      or (state <> 'sending' and finished_at is not null)),
  check (state <> 'accepted' or provider_sid is not null)
);
alter table public.weekly_report_deliveries enable row level security;
revoke all on public.weekly_report_deliveries from public, anon, authenticated, service_role;
grant select, insert, update on public.weekly_report_deliveries to service_role;

-- SECURITY INVOKER: no escalation of caller privileges. The primary key is
-- the race-safe claim. No retry of ambiguous or in-flight delivery attempts.
create function public.reserve_weekly_report(p_company_id uuid, p_period_start date, p_owner_phone text)
returns boolean language sql volatile security invoker
set search_path = pg_catalog, public, pg_temp
as $$
  with claimed as (
    insert into public.weekly_report_deliveries (company_id, period_start)
    select c.id, p_period_start
    from public.companies c
    where c.id = p_company_id and c.is_demo = false
      and c.weekly_report = true
      and c.subscription_status in ('pilot','trialing','active','past_due')
      and c.owner_phone = p_owner_phone and btrim(c.owner_phone) <> ''
    on conflict (company_id, period_start) do nothing
    returning 1
  )
  select exists(select 1 from claimed)
$$;
revoke all on function public.reserve_weekly_report(uuid,date,text) from public, anon, authenticated, service_role;
grant execute on function public.reserve_weekly_report(uuid,date,text) to service_role;
