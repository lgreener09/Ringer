-- Backend operations continue through service_role. No new client policies.
revoke all privileges on table public.pilot_requests, public.usage_reports,
  public.notification_self_test from public, anon, authenticated;

-- Keep the existing public object references, with system objects first and
-- temporary objects last. Do not grant client roles CREATE on public.
alter function public.accept_terms(uuid,text) set search_path = pg_catalog, public, pg_temp;
alter function public.create_company(text,text,text,text,text) set search_path = pg_catalog, public, pg_temp;
alter function public.is_member(uuid) set search_path = pg_catalog, public, pg_temp;
