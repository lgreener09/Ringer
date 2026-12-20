-- Singleton. Only a database operator can arm the one-shot check.
create table public.notification_self_test (
 id boolean primary key default true check(id),
 state text not null default 'idle' check(state in ('idle','requested','sending','accepted','failed')),
 requested_at timestamptz,
 checked_at timestamptz,
 last_tick timestamptz
);
alter table public.notification_self_test enable row level security;
revoke all on public.notification_self_test from public,anon,authenticated,service_role;
grant select,update(state,checked_at,last_tick) on public.notification_self_test to service_role;
insert into public.notification_self_test default values;
