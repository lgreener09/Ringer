-- Recreate the production legacy grants only in the disposable clone.
grant select on public.customer_texts to anon;
grant select,insert,update,delete on public.customer_texts to authenticated;
-- A pre-upgrade legacy reminder marker, without state/SID fields.
-- This script is only used inside the disposable PostgreSQL cluster.
insert into public.customer_texts (id,company_id,kind,to_number,body)
select '81000000-0000-4000-8000-000000000001',id,'missed_call','+14165550191','Legacy fixture'
from public.companies where slug='demo';
