-- DRAFT: sandbox-only atomic reservation of a missed-call SMS.
-- Deploy with the tracked SMS schema, before enabling the tracked send path.
-- Serializes competing missed-call reservations per company + normalized NANP number.
-- Does not submit a provider message and does not retry unknown attempts.
create or replace function public.reserve_missed_call_sms(
  p_company_id uuid, p_to text, p_body text
) returns uuid
language plpgsql volatile security invoker set search_path = '' as $$
declare
  digits text;
  canonical text;
  reserved uuid;
begin
  if p_company_id is null or p_to is null or p_body is null
    or length(p_to) > 50 or length(p_body) not between 1 and 1600
    or p_to !~ '^[+0-9(). -]+$' then return null; end if;
  digits := regexp_replace(p_to, '[^0-9]', '', 'g');
  if length(digits)=10 then digits := '1' || digits; end if;
  if digits !~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then return null; end if;
  canonical := '+' || digits;

  -- All competing tracked missed-call requests for this recipient take this
  -- transaction lock before reading history. No lock survives transaction end.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'ringer-missed-call:' || p_company_id::text || ':' || canonical, 0
  ));
  if not exists (
    select 1 from public.companies c
     where c.id=p_company_id and c.is_demo is false
       and c.missed_call_textback is distinct from false
       and c.plan in ('starter','pro','crew')
       and c.subscription_status in ('pilot','trialing','active','past_due')
  ) then return null; end if;

  -- Retain the existing conservative policy: any recorded service text within
  -- 24 hours suppresses missed-call text-back, including uncertain attempts.
  -- Normalize legacy text-history values when comparing; never erase history.
  if exists (
    select 1 from public.customer_texts t
    where t.company_id=p_company_id and t.created_at >= clock_timestamp()-interval '24 hours'
      and regexp_replace(t.to_number, '[^0-9]', '', 'g') in (digits,substring(digits from 2))
  ) then return null; end if;

  insert into public.customer_texts(company_id,job_id,to_number,kind,about_start,body,send_state)
  values (p_company_id,null,canonical,'missed_call',null,p_body,'pending')
  returning id into reserved;
  return reserved;
end $$;
revoke all on function public.reserve_missed_call_sms(uuid,text,text) from public,anon,authenticated;
grant execute on function public.reserve_missed_call_sms(uuid,text,text) to service_role;
