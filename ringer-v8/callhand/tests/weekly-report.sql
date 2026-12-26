-- The draft schema and all fixtures are transactionally rolled back. No SMS.
begin;
\if :{?weekly_schema_installed}
-- The release rehearsal already applied the exact schema.
\else
\i docs/weekly-report-reservation.draft.sql
\endif
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.weekly_report_deliveries'::regclass) then
    raise exception 'Weekly reservation RLS missing';
  end if;
  if has_table_privilege('anon','public.weekly_report_deliveries','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.weekly_report_deliveries','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege('anon','public.reserve_weekly_report(uuid,date,text)','EXECUTE')
    or has_function_privilege('authenticated','public.reserve_weekly_report(uuid,date,text)','EXECUTE')
    or not has_function_privilege('service_role','public.reserve_weekly_report(uuid,date,text)','EXECUTE')
    or has_table_privilege('service_role','public.weekly_report_deliveries','DELETE')
  then raise exception 'Unexpected weekly reservation privileges'; end if;
end $$;
insert into public.companies (id,name,slug,is_demo,weekly_report,owner_phone,subscription_status)
values
 ('70000000-0000-4000-8000-000000000001','Weekly fixture A','weekly-fixture-a',false,true,'+14165550101','active'),
 ('70000000-0000-4000-8000-000000000002','Weekly fixture B','weekly-fixture-b',false,true,'+14165550102','pilot'),
 ('70000000-0000-4000-8000-000000000003','Weekly fixture disabled','weekly-fixture-disabled',false,false,'+14165550103','active'),
 ('70000000-0000-4000-8000-000000000004','Weekly fixture demo','weekly-fixture-demo',true,true,'+14165550104','active'),
 ('70000000-0000-4000-8000-000000000005','Weekly fixture inactive','weekly-fixture-inactive',false,true,'+14165550105','canceled');
set local role service_role;
do $$
begin
  if public.reserve_weekly_report('70000000-0000-4000-8000-000000000001','2026-12-14','+14165550199')
    or public.reserve_weekly_report('70000000-0000-4000-8000-000000000003','2026-12-14','+14165550103')
    or public.reserve_weekly_report('70000000-0000-4000-8000-000000000004','2026-12-14','+14165550104')
    or public.reserve_weekly_report('70000000-0000-4000-8000-000000000005','2026-12-14','+14165550105')
  then raise exception 'Ineligible reservation'; end if;
  if not public.reserve_weekly_report('70000000-0000-4000-8000-000000000001','2026-12-14','+14165550101')
    then raise exception 'Missing first reservation'; end if;
  if public.reserve_weekly_report('70000000-0000-4000-8000-000000000001','2026-12-14','+14165550101')
    then raise exception 'Duplicate weekly report reservation'; end if;
  if not public.reserve_weekly_report('70000000-0000-4000-8000-000000000002','2026-12-14','+14165550102')
    then raise exception 'Tenant B should have independent reservation'; end if;
  update public.weekly_report_deliveries set state='unknown',finished_at=now()
    where company_id='70000000-0000-4000-8000-000000000001' and period_start='2026-12-14';
  if public.reserve_weekly_report('70000000-0000-4000-8000-000000000001','2026-12-14','+14165550101')
    then raise exception 'Ambiguous submission was re-reserved'; end if;
  if not public.reserve_weekly_report('70000000-0000-4000-8000-000000000001','2026-12-21','+14165550101')
    then raise exception 'A later week should have independent reservation'; end if;
  if (select count(*) from public.weekly_report_deliveries) <> 3
    then raise exception 'Unexpected reservation count'; end if;
end $$;
reset role;
rollback;
select 'Weekly report reservation, role isolation and duplicate suppression passed' as result;
