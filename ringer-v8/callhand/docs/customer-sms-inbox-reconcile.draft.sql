-- Sandbox-stage bounded reconciliation, invoked by an authorized operator or future worker.
-- Never sends SMS. Leaves unmatched callbacks intact for investigation.
-- Must run after callback inbox and customer_texts migrations.
-- Rotates through inbox rows so unmatched or settled older records do not starve newer callbacks.
alter table public.customer_sms_callback_inbox add column if not exists last_checked_at timestamptz;
create index if not exists customer_sms_callback_inbox_scan_idx
  on public.customer_sms_callback_inbox(last_checked_at asc nulls first, first_seen_at, provider_sid);
create or replace function public.reconcile_customer_sms_inbox(p_limit integer default 50)
returns table(processed integer, unmatched integer)
language plpgsql security invoker set search_path='' as $$
declare
  rec record;
  v_updated integer;
  v_processed integer := 0;
  v_unmatched integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'invalid reconciliation limit';
  end if;
  for rec in
    select i.provider_sid,i.provider_status,i.error_code,t.id,t.send_state
    from public.customer_sms_callback_inbox i
    left join public.customer_texts t on t.provider_sid=i.provider_sid
    order by i.last_checked_at asc nulls first, i.first_seen_at, i.provider_sid
    limit p_limit
    for update of i skip locked
  loop
    update public.customer_sms_callback_inbox
      set last_checked_at=clock_timestamp()
      where provider_sid=rec.provider_sid;
    if rec.id is null then
      v_unmatched := v_unmatched + 1;
      continue;
    end if;
    if rec.send_state=rec.provider_status or
       (rec.send_state in ('delivered','failed','cancelled') and rec.provider_status='accepted') then
      -- Already settled or stale; retain audit entry, do not rewrite terminal state.
      v_processed := v_processed + 1;
      continue;
    end if;
    if rec.send_state='accepted' and rec.provider_status in ('delivered','failed') or
       rec.send_state='unknown' and rec.provider_status in ('accepted','delivered','failed') or
       rec.send_state='sending' and rec.provider_status in ('accepted','delivered','failed') then
      update public.customer_texts
        set send_state=rec.provider_status,
            last_error_code=left(rec.error_code,32),
            resolved_at=case when rec.provider_status in ('delivered','failed') then now() else resolved_at end
        where id=rec.id and send_state=rec.send_state and provider_sid=rec.provider_sid;
      get diagnostics v_updated=row_count;
      v_processed := v_processed + v_updated;
    end if;
  end loop;
  return query select v_processed,v_unmatched;
end $$;
revoke all on function public.reconcile_customer_sms_inbox(integer) from public,anon,authenticated;
grant execute on function public.reconcile_customer_sms_inbox(integer) to service_role;
