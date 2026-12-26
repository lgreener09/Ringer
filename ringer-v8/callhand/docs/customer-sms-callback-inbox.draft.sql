-- Sandbox-only durable inbox for signed Twilio status callbacks that arrive before SID persistence.
-- No SMS is created or retried by this inbox.
create table if not exists public.customer_sms_callback_inbox (
  provider_sid text primary key check (provider_sid ~ '^SM[[:xdigit:]]{32}$'),
  provider_status text not null check (provider_status in ('accepted','delivered','failed')),
  error_code text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table public.customer_sms_callback_inbox enable row level security;
revoke all on public.customer_sms_callback_inbox from public, anon, authenticated;
grant select, insert, update, delete on public.customer_sms_callback_inbox to service_role;
-- Persist only signed, normalized events; terminal states outrank accepted.
create or replace function public.record_customer_sms_callback(p_sid text,p_status text,p_error text default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_sid is null or p_sid !~ '^SM[[:xdigit:]]{32}$' or p_status not in ('accepted','delivered','failed') then return false; end if;
 insert into public.customer_sms_callback_inbox(provider_sid,provider_status,error_code)
 values(p_sid,p_status,left(p_error,32))
 on conflict(provider_sid) do update
 set provider_status=case when customer_sms_callback_inbox.provider_status in ('delivered','failed')
                           then customer_sms_callback_inbox.provider_status
                          else excluded.provider_status end,
     error_code=case when customer_sms_callback_inbox.provider_status in ('delivered','failed')
                       then customer_sms_callback_inbox.error_code else excluded.error_code end,
     last_seen_at=now();
 return true;
end $$;
revoke all on function public.record_customer_sms_callback(text,text,text) from public,anon,authenticated;
grant execute on function public.record_customer_sms_callback(text,text,text) to service_role;
-- Cleanup only after resolution; unresolved entries must not be dropped silently.
