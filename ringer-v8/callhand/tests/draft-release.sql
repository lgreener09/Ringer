-- Verify the actual ordered draft SQL, not just regexes or isolated migrations.
-- This runs after every draft migration in a cloned disposable database.
begin;
do $$
declare f text; r name;
begin
 if not exists(select 1 from public.customer_texts where id='81000000-0000-4000-8000-000000000001'
     and send_state='unknown' and provider_sid is null and attempted_at is null) then
   raise exception 'Legacy SMS marker became eligible for send or was lost';
 end if;
 foreach f in array array[
  'public.claim_customer_sms(uuid,uuid)',
  'public.transition_customer_sms(uuid,text,text,text,text)',
  'public.record_customer_sms_callback(text,text,text)',
  'public.reconcile_customer_sms_inbox(integer)',
  'public.customer_sms_reconciliation_health()',
  'public.prune_resolved_customer_sms_callbacks(integer,interval)',
  'public.reserve_missed_call_sms(uuid,text,text)',
  'public.reserve_weekly_report(uuid,date,text)'
 ] loop
  if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE')
    or not has_function_privilege('service_role',f,'EXECUTE')
    or (select prosecdef from pg_proc where oid=to_regprocedure(f))
  then raise exception 'Unsafe or missing draft RPC grants for %',f; end if;
 end loop;
 foreach r in array array['anon'::name,'authenticated'::name] loop
   if has_table_privilege(r,'public.customer_texts','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      or has_any_column_privilege(r,'public.customer_texts','INSERT,UPDATE,REFERENCES')
      or (r='anon' and has_table_privilege(r,'public.customer_texts','SELECT'))
      or has_column_privilege(r,'public.customer_texts','send_state','UPDATE')
      or has_column_privilege(r,'public.customer_texts','provider_sid','UPDATE')
      or has_column_privilege(r,'public.customer_texts','send_state','INSERT')
      or has_column_privilege(r,'public.companies','stripe_sync_revision','UPDATE')
      or has_table_privilege(r,'public.customer_sms_callback_inbox','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'public.weekly_report_deliveries','SELECT,INSERT,UPDATE,DELETE')
   then raise exception 'Unexpected client draft data privileges for %',r; end if;
 end loop;
 if not has_table_privilege('authenticated','public.customer_texts','SELECT')
   or not has_table_privilege('service_role','public.customer_texts','SELECT')
   or not has_table_privilege('service_role','public.customer_texts','INSERT')
   or not has_table_privilege('service_role','public.customer_texts','UPDATE')
 then raise exception 'Required customer text read/write grants lost'; end if;
end $$;

insert into auth.users(id) values
 ('81000000-0000-4000-8000-000000000011'),('81000000-0000-4000-8000-000000000012');
insert into public.companies(id,name,slug,is_demo,subscription_status,missed_call_textback,owner_phone)
values
 ('81000000-0000-4000-8000-000000000021','Release A','draft-release-a',false,'active',true,'+14165550121'),
 ('81000000-0000-4000-8000-000000000022','Release B','draft-release-b',false,'pilot',true,'+14165550122'),
 ('81000000-0000-4000-8000-000000000023','Release inactive','draft-release-inactive',false,'canceled',true,'+14165550123'),
 ('81000000-0000-4000-8000-000000000024','Release disabled','draft-release-disabled',false,'active',false,'+14165550124'),
 ('81000000-0000-4000-8000-000000000025','Release demo','draft-release-demo',true,'active',true,'+14165550125');
insert into public.company_members(company_id,user_id,role) values
 ('81000000-0000-4000-8000-000000000021','81000000-0000-4000-8000-000000000011','owner'),
 ('81000000-0000-4000-8000-000000000022','81000000-0000-4000-8000-000000000012','owner');
insert into public.customer_texts(id,company_id,kind,to_number,body)
values ('81000000-0000-4000-8000-000000000031','81000000-0000-4000-8000-000000000021','missed_call','+14165550171','Tenant A fixture'),
 ('81000000-0000-4000-8000-000000000032','81000000-0000-4000-8000-000000000022','missed_call','+14165550172','Tenant B fixture');

set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000011',true);
do $$
begin
 if not exists(select 1 from public.customer_texts where id='81000000-0000-4000-8000-000000000031')
   or exists(select 1 from public.customer_texts where id='81000000-0000-4000-8000-000000000032')
 then raise exception 'Customer text RLS breaks tenant A isolation'; end if;
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000012',true);
do $$
begin
 if not exists(select 1 from public.customer_texts where id='81000000-0000-4000-8000-000000000032')
   or exists(select 1 from public.customer_texts where id='81000000-0000-4000-8000-000000000031')
 then raise exception 'Customer text RLS breaks tenant B isolation'; end if;
end $$;
reset role;

set local role service_role;
do $$
declare a uuid; b uuid; n integer;
 sid text:='SM11111111111111111111111111111111';
 unmatched_sid text:='SM22222222222222222222222222222222';
begin
 if public.claim_customer_sms('81000000-0000-4000-8000-000000000001',gen_random_uuid())
   or public.claim_customer_sms('81000000-0000-4000-8000-000000000031',gen_random_uuid())
 then raise exception 'Legacy marker eligible for automated submission'; end if;
 a:=public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000021','416-555-0181','Fixture');
 b:=public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000022','+14165550181','Fixture');
 if a is null or b is null or a=b then raise exception 'Independent tenant reservations failed'; end if;
 if public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000021','+1 (416) 555-0181','Fixture') is not null
   or public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000023','+14165550183','Fixture') is not null
   or public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000024','+14165550184','Fixture') is not null
   or public.reserve_missed_call_sms('81000000-0000-4000-8000-000000000025','+14165550185','Fixture') is not null
 then raise exception 'Duplicate/ineligible missed-call reservation accepted'; end if;
 if not public.claim_customer_sms(a,gen_random_uuid()) then raise exception 'First claim failed'; end if;
 if public.claim_customer_sms(a,gen_random_uuid()) then raise exception 'Duplicate claim allowed'; end if;
 if not public.record_customer_sms_callback(sid,'delivered',null) then raise exception 'Early delivered callback persistence failed'; end if;
 if not public.record_customer_sms_callback(sid,'accepted',null) then raise exception 'Early accepted callback persistence failed'; end if;
 if not public.record_customer_sms_callback(unmatched_sid,'accepted',null) then raise exception 'Unmatched callback persistence failed'; end if;
 if (select provider_status from public.customer_sms_callback_inbox where provider_sid=sid) is distinct from 'delivered'
 then raise exception 'Stale accepted callback overwrote delivery'; end if;
 if (select unmatched from public.reconcile_customer_sms_inbox(50))<>2
 then raise exception 'Early callbacks should remain unmatched before SID persistence'; end if;
 if not public.transition_customer_sms(a,'sending','accepted',sid,null)
 then raise exception 'SID persistence transition failed'; end if;
 select processed into n from public.reconcile_customer_sms_inbox(50);
 if n is distinct from 1 then raise exception 'Unexpected processed callback count: %',n; end if;
 if (select send_state from public.customer_texts where id=a) is distinct from 'delivered'
 then raise exception 'Early callback did not reconcile to delivered'; end if;
 if public.transition_customer_sms(a,'delivered','accepted',sid,null) then
  raise exception 'Terminal delivery regressed';
 end if;
 update public.customer_sms_callback_inbox
 set first_seen_at=now()-interval '40 days',last_seen_at=now()-interval '40 days',last_checked_at=now()
 where provider_sid in (sid,unmatched_sid);
 update public.customer_texts set send_state='unknown',attempted_at=now()-interval '2 hours' where id=b;
 if (select stale_unmatched from public.customer_sms_reconciliation_health())<>1
    or (select stale_unknown from public.customer_sms_reconciliation_health())<>1
 then raise exception 'Stale SMS health counters incorrect'; end if;
 if public.prune_resolved_customer_sms_callbacks(50,interval '30 days')<>1 then
   raise exception 'Retention did not remove the exact resolved callback';
 end if;
 if exists(select 1 from public.customer_sms_callback_inbox where provider_sid=sid)
   or not exists(select 1 from public.customer_sms_callback_inbox where provider_sid=unmatched_sid)
 then raise exception 'Retention removed unmatched or retained resolved callback'; end if;
 update public.companies set stripe_sync_revision=1 where id='81000000-0000-4000-8000-000000000021' and stripe_sync_revision=0;
 get diagnostics n=row_count;
 if n<>1 then raise exception 'First Stripe revision write failed'; end if;
 update public.companies set stripe_sync_revision=2 where id='81000000-0000-4000-8000-000000000021' and stripe_sync_revision=0;
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Stale Stripe revision write succeeded'; end if;
end $$;
reset role;
rollback;
select 'Ordered draft migration, legacy SMS, two-tenant RLS, callback lifecycle, retention, missed-call and Stripe CAS passed' as result;
