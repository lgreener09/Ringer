begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  first_job uuid:=gen_random_uuid(); next_job uuid:=gen_random_uuid();
  t timestamptz:=date_trunc('hour',now())+interval '24 hours';
  h interval:=interval '1 hour';
begin
  insert into public.companies(id,name,slug) values(a,'Calendar A',a::text),(b,'Calendar B',b::text);
  -- Adjacent visits and separate shops must remain independent.
  insert into public.jobs(id,company_id,source,urgency,summary,status,scheduled_start,scheduled_end) values
    (first_job,a,'call','routine','first','scheduled',t,t+h),
    (next_job,a,'call','routine','next','dispatched',t+h,t+2*h),
    (gen_random_uuid(),b,'call','routine','other','scheduled',t,t+h);
  begin
    insert into public.jobs(company_id,source,urgency,summary,status,scheduled_start,scheduled_end)
    values(a,'call','routine','duplicate','scheduled',t,t+h);
    raise exception 'Duplicate booking allowed';
  exception when exclusion_violation then null; end;
  begin
    update public.jobs set scheduled_start=t+h-interval '1 second' where id=next_job;
    raise exception 'Overlapping dispatch allowed';
  exception when exclusion_violation then null; end;
  begin
    update public.jobs set scheduled_end=t where id=first_job;
    raise exception 'Zero duration allowed';
  exception when check_violation then null; end;
  if not exists(select from public.jobs where id=next_job and scheduled_start=t+h) or
     not exists(select from public.jobs where id=first_job and scheduled_end=t+h)
  then raise exception 'Rejected edit damaged original booking'; end if;
  update public.jobs set status='cancelled' where id=first_job;
  insert into public.jobs(company_id,source,urgency,summary,status,scheduled_start,scheduled_end)
  values(a,'call','routine','replacement','scheduled',t,t+h);
  begin
    update public.jobs set status='scheduled' where id=first_job;
    raise exception 'Reactivated cancelled booking over its replacement';
  exception when exclusion_violation then null; end;
end $$;
rollback;
