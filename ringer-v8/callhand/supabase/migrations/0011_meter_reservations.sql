-- A retry must submit the same range, even if another call ended meanwhile.
alter table public.usage_reports
 add column pending_until_minute integer,
 add column pending_since timestamptz,
 add column pending_customer text,
 add constraint usage_pending_valid check (
  (pending_until_minute is null and pending_since is null and pending_customer is null)
  or (pending_until_minute is not null and pending_until_minute > overage_minutes_reported
      and pending_since is not null and pending_customer is not null)
 );
create function public.reserve_usage(p_shop uuid,p_period timestamptz,p_customer text,p_total integer)
returns table(previous_total integer,next_total integer,event_time bigint)
language plpgsql security invoker set search_path='' as $$
declare r public.usage_reports%rowtype;
begin
 if p_total <= 0 or not exists(select from public.companies where id=p_shop and not is_demo
    and stripe_customer_id=p_customer and subscription_status='active' and plan in ('pro','crew')
    and date_trunc('milliseconds',current_period_start)=p_period) then return; end if;
 insert into public.usage_reports(company_id,period_start,overage_minutes_reported)
 values(p_shop,p_period,0) on conflict do nothing;
 select * into strict r from public.usage_reports where company_id=p_shop and period_start=p_period for update;
 if r.pending_until_minute is not null then
   if r.pending_customer<>p_customer or r.pending_since < now()-interval '20 hours' then
     raise exception 'Reconcile prior meter submission before retrying';
   end if;
 elsif p_total > r.overage_minutes_reported then
   update public.usage_reports set pending_until_minute=p_total,pending_since=now(),pending_customer=p_customer
   where company_id=p_shop and period_start=p_period returning * into r;
 else return;
 end if;
 return query select r.overage_minutes_reported,r.pending_until_minute,floor(extract(epoch from r.pending_since))::bigint;
end $$;
revoke execute on function public.reserve_usage(uuid,timestamptz,text,integer) from public,anon,authenticated;
grant execute on function public.reserve_usage(uuid,timestamptz,text,integer) to service_role;
