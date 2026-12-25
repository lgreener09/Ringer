-- Sandbox-only, read-only SMS callback health metrics.
-- Counts unmatched callbacks older than 60 minutes, and unresolved tracked messages.
-- No customer messages or alerts are sent by this function.
create or replace function public.customer_sms_reconciliation_health()
returns table(stale_unmatched bigint, stale_unknown bigint)
language sql stable security invoker set search_path='' as $$
  select
    (select count(*)
     from public.customer_sms_callback_inbox i
     where i.first_seen_at < now()-interval '60 minutes'
       and not exists (select 1 from public.customer_texts t where t.provider_sid=i.provider_sid)),
    (select count(*)
     from public.customer_texts t
     where t.send_state='unknown' and t.attempted_at < now()-interval '60 minutes');
$$;
revoke all on function public.customer_sms_reconciliation_health() from public,anon,authenticated;
grant execute on function public.customer_sms_reconciliation_health() to service_role;
