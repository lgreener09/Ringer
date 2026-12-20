create index notification_company_created on public.notification_outbox(company_id, created_at desc);
