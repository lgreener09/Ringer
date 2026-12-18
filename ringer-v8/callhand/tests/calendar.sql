-- Run in a disposable migrated database.
begin;
do $$
declare
  shop uuid := gen_random_uuid();
  visit uuid := gen_random_uuid();
  t timestamptz := now() + interval '1 day';
  original uuid;
begin
  insert into companies(id,name,slug) values(shop,'Calendar test',shop::text);
  insert into jobs(id,company_id,source,status,urgency,summary,scheduled_start,scheduled_end)
    values(visit,shop,'manual','scheduled','routine','Example',t,t+interval '1 hour');
  begin
    insert into jobs(company_id,source,status,urgency,summary,scheduled_start,scheduled_end)
      values(shop,'manual','scheduled','routine','Partial overlap',t+interval '30 minutes',t+interval '90 minutes');
    raise exception 'Overlap allowed without Google';
  exception when exclusion_violation then null;
  end;
  insert into google_connections(company_id,credential) values(shop,'placeholder');
  select event_id into strict original from google_job_sync where job_id=visit and pending;
  begin
    insert into jobs(company_id,source,status,urgency,summary,scheduled_start,scheduled_end)
      values(shop,'call','scheduled','routine','Overlap',t,t+interval '1 hour');
    raise exception 'Overlap was not blocked';
  exception when exclusion_violation then null;
  end;
  update google_job_sync set pending=false where job_id=visit;
  update jobs set scheduled_start=t+interval '1 hour',scheduled_end=t+interval '2 hours' where id=visit;
  perform 1 from google_job_sync where job_id=visit and event_id=original and pending;
  if not found then raise exception 'Move lost its event'; end if;
  update google_job_sync set pending=false where job_id=visit;
  update jobs set status='cancelled' where id=visit;
  perform 1 from google_job_sync where job_id=visit and event_id=original and pending;
  if not found then raise exception 'Missing cancellation'; end if;
  delete from google_connections where company_id=shop;
  if exists(select 1 from google_job_sync where job_id=visit and pending) then raise exception 'Disconnect failed'; end if;
end $$;
rollback;
