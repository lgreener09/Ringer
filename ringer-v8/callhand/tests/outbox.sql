-- Run after the migration inside a disposable transaction.
set local role service_role;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); r record;
begin
 insert into public.companies(id,name,slug,is_demo,owner_phone) values(a,'Fixture',a::text,false,'+14165550100'),(b,'Demo',b::text,true,null);
 insert into public.jobs(id,company_id,source,urgency,summary,queue_alerts)
 values(j,a,'call','emergency','fixture',true),(gen_random_uuid(),b,'call','emergency','fixture',true),(gen_random_uuid(),a,'call','routine','legacy',false);
 if (select count(*) from public.notification_outbox where company_id in(a,b))<>2 then raise exception 'incorrect enqueue'; end if;
 if exists(select from public.claim_notification_outbox(2,b,j)) then raise exception 'cross-company claim'; end if;
 perform public.claim_notification_outbox(2,a,j);
 if exists(select from public.claim_notification_outbox(2,a,j)) then raise exception 'double claim'; end if;
 update public.notification_outbox set next_attempt_at=now()-interval '2 minutes' where job_id=j;
 select * into strict r from public.claim_notification_outbox(2,a,j);
 if r.kind<>'escalation' or (select count(*) from public.notification_outbox where job_id=j and status='unknown')<>2 then raise exception 'lost escalation'; end if;
 update public.notification_outbox set status='exhausted' where job_id=j and kind='dispatch';
 if (select count(*) from public.notification_outbox where job_id=j and kind='escalation')<>1 then raise exception 'duplicate'; end if;
 if has_function_privilege('authenticated','public.claim_notification_outbox(integer,uuid,uuid)','execute') then raise exception 'unsafe grant'; end if;

 -- The retry worker uses this same two-minute threshold for immediate pickup.
 -- now() is stable for this transaction, so test the exact boundary without sleeps.
 insert into public.jobs(company_id,source,urgency,summary,queue_alerts)
 select a,'call','emergency','poll fixture',true from generate_series(1,2);
 update public.notification_outbox
 set status='accepted', sid=id::text, attempts=1, created_at=now()-interval '119 seconds',
     next_attempt_at=now()+interval '5 minutes'
 where company_id=a and job_id<>j and kind='dispatch';
 if exists(select from public.notification_outbox where company_id=a and job_id<>j and kind='escalation')
 then raise exception 'premature email escalation'; end if;
 update public.notification_outbox set created_at=now()-interval '2 minutes'
 where company_id=a and job_id<>j and kind='dispatch';
 update public.notification_outbox set status='accepted'
 where company_id=a and job_id<>j and kind='dispatch';
 if (select count(distinct job_id) from public.notification_outbox
     where company_id=a and job_id<>j and kind='escalation')<>2
 then raise exception 'missing escalation at two minutes'; end if;
 if (select count(*) from public.claim_notification_outbox(2,a,null)
     where kind='escalation' and job_id<>j)<>2
 then raise exception 'emergency emails should precede pending owner alerts'; end if;
 if exists(select from public.claim_notification_outbox(2,a,null) where kind='escalation')
 then raise exception 'email claimed twice'; end if;
end $$;
reset role;
