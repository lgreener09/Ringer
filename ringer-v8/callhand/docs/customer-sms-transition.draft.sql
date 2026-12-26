-- Atomic status transition for tracked customer SMS.
-- Service role only; do not expose to browser clients.
-- A status callback can arrive before the sender stores provider_sid:
-- if the SID has not been stored, return false for later reconciliation.
create or replace function public.transition_customer_sms(
  p_id uuid, p_from text, p_to text, p_sid text, p_error_code text default null
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if p_id is null or p_sid is null or p_sid !~ '^SM[[:xdigit:]]{32}$' then return false; end if;
  if p_to not in ('accepted','delivered','failed','unknown') then return false; end if;
  if not (
    (p_from='sending' and p_to in ('accepted','delivered','failed','unknown')) or
    (p_from='accepted' and p_to in ('delivered','failed','unknown')) or
    (p_from='unknown' and p_to in ('accepted','delivered','failed'))
  ) then return false; end if;
  update public.customer_texts
     set send_state=p_to,
         provider_sid=coalesce(provider_sid,p_sid),
         last_error_code=left(p_error_code,32),
         resolved_at=case when p_to in ('delivered','failed') then now() else resolved_at end
   where id=p_id and send_state=p_from
     and (provider_sid is null or provider_sid=p_sid);
  get diagnostics n=row_count;
  return n=1;
end $$;
revoke all on function public.transition_customer_sms(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.transition_customer_sms(uuid,text,text,text,text) to service_role;
