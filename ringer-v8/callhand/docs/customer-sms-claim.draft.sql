-- Sandbox-tested atomic SMS claim; deploy only with matching schema migration.
-- A claim is a one-way attempt marker. Expired sending claims MUST NOT be
-- automatically returned to pending: Twilio may have received the request.
create or replace function public.claim_customer_sms(p_id uuid, p_token uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if p_token is null then return false; end if;
  update public.customer_texts
     set send_state='sending',
         claim_token=p_token,
         attempted_at=now(),
         claim_expires_at=now()+interval '2 minutes'
   where id=p_id and send_state='pending' and attempted_at is null;
  get diagnostics n = row_count;
  return n=1;
end $$;
revoke all on function public.claim_customer_sms(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.claim_customer_sms(uuid,uuid) to service_role;
