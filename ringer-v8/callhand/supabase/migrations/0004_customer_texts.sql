-- Texts to homeowners (confirmation, reminder, on the way, review request, missed-call text-back)
-- and the weekly results text to the owner.

alter table companies
  add column if not exists text_confirmations boolean not null default true,
  add column if not exists text_reminders boolean not null default true,
  add column if not exists text_on_the_way boolean not null default true,
  add column if not exists text_review_requests boolean not null default false,
  add column if not exists google_review_url text,
  add column if not exists missed_call_textback boolean not null default true,
  add column if not exists weekly_report boolean not null default true;

grant update (text_confirmations, text_reminders, text_on_the_way, text_review_requests, google_review_url, missed_call_textback, weekly_report)
  on companies to authenticated;

-- Every text sent to a customer, for the job page and to avoid sending the same one twice.
create table if not exists customer_texts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  job_id uuid references jobs(id) on delete cascade,
  to_number text not null,
  kind text not null check (kind in ('confirmation','reminder','on_the_way','review_request','missed_call','emergency_ack')),
  -- For confirmations/reminders: the appointment time the text was about, so a reschedule sends a fresh one.
  about_start timestamptz,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists customer_texts_job on customer_texts (job_id);
create index if not exists customer_texts_number on customer_texts (company_id, to_number, created_at);
-- One on-the-way and one review request per job; one confirmation/reminder per appointment time.
create unique index if not exists customer_texts_once
  on customer_texts (job_id, kind, coalesce(about_start, 'epoch'::timestamptz))
  where job_id is not null;

alter table customer_texts enable row level security;
create policy "members read customer texts" on customer_texts for select using (is_member(company_id));
