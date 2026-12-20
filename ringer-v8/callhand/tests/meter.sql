begin;
set local role service_role;
do $$
declare a uuid:=gen_random_uuid(); t timestamptz:=date_trunc('milliseconds',now()); r record; s record;
begin
 insert into public.companies(id,name,slug,stripe_customer_id,subscription_status,plan,current_period_start)
 values(a,'Meter fixture',a::text,'cus_fixture','active','pro',t);
 if exists(select from public.reserve_usage(a,t,'other',4)) then raise exception 'wrong customer'; end if;
 select * into strict r from public.reserve_usage(a,t,'cus_fixture',4);
 select * into strict s from public.reserve_usage(a,t,'cus_fixture',7);
 if r.previous_total<>0 or r.next_total<>4 or r is distinct from s then raise exception 'overlap'; end if;
 update public.usage_reports set pending_until_minute=null,pending_since=null,pending_customer=null,overage_minutes_reported=4 where company_id=a;
 if exists(select from public.reserve_usage(a,t,'cus_fixture',4)) then raise exception 'replay'; end if;
 select * into strict s from public.reserve_usage(a,t,'cus_fixture',7);
 if s.previous_total<>4 or s.next_total<>7 then raise exception 'incorrect delta'; end if;
 if has_function_privilege('authenticated','public.reserve_usage(uuid,timestamptz,text,integer)','execute') then raise exception 'unsafe grant'; end if;
end $$;
rollback;
