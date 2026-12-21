-- Scope this change to application tables. Keep service_role and owner rights intact.
-- This does not enable access or change any row-level policy.
revoke truncate, references, trigger on table
  public.calls, public.companies, public.company_members, public.customer_texts,
  public.customers, public.email_messages, public.email_threads, public.jobs,
  public.pilot_requests, public.usage_alerts, public.usage_reports, public.workers
from authenticated, anon;
