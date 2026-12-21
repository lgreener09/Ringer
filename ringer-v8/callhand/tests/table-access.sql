-- Check effective privileges, including grants inherited through PUBLIC.
do $$
declare
  relation regclass;
  client_role text;
begin
  for relation in
    select oid::regclass from pg_class
    where relnamespace = 'public'::regnamespace and relkind in ('r','p')
  loop
    foreach client_role in array array['authenticated','anon'] loop
      if has_table_privilege(client_role,relation,'TRUNCATE,TRIGGER')
          or has_any_column_privilege(client_role,relation,'REFERENCES') then
        raise exception 'Administrative table privileges for % on %',client_role,relation;
      end if;
    end loop;
    if not exists(select from pg_class where oid=relation and relrowsecurity) then
      raise exception 'RLS disabled on %',relation;
    end if;
  end loop;
  if not has_table_privilege('authenticated','public.jobs','SELECT')
    or not has_table_privilege('service_role','public.jobs','INSERT')
    or not has_column_privilege('authenticated','public.call_watch','reviewed','UPDATE')
    or has_column_privilege('authenticated','public.companies','stripe_customer_id','UPDATE')
  then raise exception 'Unexpected application permissions'; end if;
end $$;

do $$
declare t regclass; client name;
begin
  foreach t in array array['public.pilot_requests'::regclass,'public.usage_reports'::regclass,
                           'public.notification_self_test'::regclass] loop
    foreach client in array array['anon'::name,'authenticated'::name] loop
      if has_any_column_privilege(client,t,'SELECT,INSERT,UPDATE,REFERENCES') or
         has_table_privilege(client,t,'DELETE,TRIGGER,TRUNCATE') then
        raise exception 'Client grant on backend table % for %',t,client;
      end if;
    end loop;
    if not has_table_privilege('service_role',t,'SELECT') then
      raise exception 'Missing backend read access for %',t;
    end if;
  end loop;
end $$;
