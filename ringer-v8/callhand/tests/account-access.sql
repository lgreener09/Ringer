begin;
do $$
declare u uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid(); c uuid; other_shop uuid; booking uuid:=gen_random_uuid(); f text;
begin
 foreach f in array array['public.create_company(text,text,text,text,text)','public.accept_terms(uuid,text)','public.is_member(uuid)']
 loop
   if has_function_privilege('anon',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
     raise exception 'Unexpected grants on %',f;
   end if;
   if not exists (
     select from pg_catalog.pg_proc p
     where p.oid=f::regprocedure and p.prosecdef
       and 'search_path=pg_catalog, public, pg_temp'=any(p.proconfig)
   ) then raise exception 'Unexpected execution context on %',f; end if;
 end loop;
 -- Restores must not expose additional privileged routines to client roles.
 if exists (
   select from pg_catalog.pg_proc p
   where p.pronamespace='public'::regnamespace and p.prosecdef
     and (has_function_privilege('anon',p.oid,'execute') or
          (has_function_privilege('authenticated',p.oid,'execute') and
           p.oid not in ('public.create_company(text,text,text,text,text)'::regprocedure,
                         'public.accept_terms(uuid,text)'::regprocedure,
                         'public.is_member(uuid)'::regprocedure)))
 ) then raise exception 'Unreviewed client access to a privileged public function'; end if;
 insert into auth.users(id) values(u),(other_user);
 perform set_config('request.jwt.claim.sub',u::text,true);
 set local role authenticated;
 c:=public.create_company('Synthetic shop',u::text,'plumbing','+14165550123','fixture-v1');
 if not public.is_member(c) or public.is_member(gen_random_uuid()) then raise exception 'Membership scope'; end if;
 perform public.accept_terms(c,'fixture-v2');
 if not exists(select from public.companies where id=c and terms_version='fixture-v2' and terms_accepted_by=u)
 then raise exception 'Missing terms record'; end if;

 -- Simulate a booking created by the backend after onboarding.
 reset role;
 insert into public.jobs(id,company_id,source,urgency,summary,status,scheduled_start,scheduled_end)
 values(booking,c,'call','routine','Fixture visit','scheduled',now()+interval '1 day',now()+interval '25 hours');
 set local role authenticated;
 if not exists(select from public.jobs where id=booking and company_id=c and status='scheduled')
 then raise exception 'Booking missing from own dashboard'; end if;

 perform set_config('request.jwt.claim.sub',other_user::text,true);
 other_shop:=public.create_company('Second shop',other_user::text,'plumbing','+14165550124','fixture-v1');
 if not public.is_member(other_shop) or public.is_member(c)
    or exists(select from public.companies where id=c)
    or exists(select from public.company_members where company_id=c)
    or exists(select from public.jobs where id=booking)
 then raise exception 'Second shop can read first shop data or lost own access'; end if;
 begin
   perform public.accept_terms(c,'unauthorized');
   raise exception 'Cross-shop terms change allowed';
 exception when raise_exception then if sqlerrm <> 'not a member' then raise; end if; end;
 begin
   update public.jobs set summary='unauthorized' where id=booking;
   if found then raise exception 'Cross-shop booking edit allowed'; end if;
 exception when insufficient_privilege then null; end;
 begin
   delete from public.jobs where id=booking;
   if found then raise exception 'Cross-shop booking deletion allowed'; end if;
 exception when insufficient_privilege then null; end;
 reset role;
 if not exists(select from public.jobs where id=booking and summary='Fixture visit')
    or not exists(select from public.companies where id=c and terms_accepted_by=u and terms_version='fixture-v2')
 then raise exception 'Original booking or terms changed'; end if;
end $$;
rollback;
