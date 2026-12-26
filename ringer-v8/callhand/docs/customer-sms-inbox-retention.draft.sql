-- Sandbox-only retention. Explicit operator invocation; never automatically delete unmatched callbacks.
-- Run after inbox, customer_texts and reconciliation migrations.
-- Deletes at most p_limit matched, terminal, old callbacks per invocation.
create or replace function public.prune_resolved_customer_sms_callbacks(
  p_limit integer default 50,
  p_min_age interval default interval '30 days'
) returns integer
language plpgsql security invoker set search_path='' as $$
declare v_deleted integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 or
     p_min_age is null or p_min_age < interval '30 days' then
    raise exception 'invalid retention parameters';
  end if;
  with candidates as (
    select i.provider_sid
    from public.customer_sms_callback_inbox i
    join public.customer_texts t on t.provider_sid=i.provider_sid
    where i.last_seen_at < now()-p_min_age
      and i.last_checked_at is not null
      and t.send_state in ('delivered','failed','cancelled')
      and (t.send_state=i.provider_status or
           (t.send_state in ('delivered','failed','cancelled') and i.provider_status='accepted'))
    order by i.last_seen_at,i.provider_sid
    limit p_limit
    for update of i skip locked
  )
  delete from public.customer_sms_callback_inbox i
  using candidates c
  where i.provider_sid=c.provider_sid;
  get diagnostics v_deleted=row_count;
  return v_deleted;
end $$;
revoke all on function public.prune_resolved_customer_sms_callbacks(integer,interval) from public,anon,authenticated;
grant execute on function public.prune_resolved_customer_sms_callbacks(integer,interval) to service_role;
