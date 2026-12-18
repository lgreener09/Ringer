import type { Urgency } from "@/lib/trade-packs";

export type JobStatus = "new" | "scheduled" | "dispatched" | "done" | "cancelled";
export type ThreadStatus = "open" | "booked" | "closed" | "needs_human";

export interface Company {
  id: string;
  name: string;
  slug: string;
  trade_pack: string;
  timezone: string;
  service_area: string | null;
  business_hours: Record<string, [string, string] | null>;
  ai_phone_number: string | null;
  owner_phone: string | null;
  oncall_phone: string | null;
  reply_from_name: string | null;
  subscription_status: string | null;
  plan: string;
  current_period_start: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  is_demo: boolean;
  services_offered?: string | null;
  services_not_offered?: string | null;
  pricing_policy?: string | null;
  payment_methods?: string | null;
  warranty?: string | null;
  emergency_notes?: string | null;
  faq?: { q: string; a: string }[] | null;
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  text_confirmations?: boolean | null;
  text_reminders?: boolean | null;
  text_on_the_way?: boolean | null;
  text_review_requests?: boolean | null;
  google_review_url?: string | null;
  missed_call_textback?: boolean | null;
  weekly_report?: boolean | null;
}

export interface CustomerRef {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
}

export interface WorkerRef {
  id: string;
  name: string;
  phone: string;
  active: boolean;
}

export interface Job {
  id: string;
  status: JobStatus;
  urgency: Urgency;
  job_type: string | null;
  summary: string;
  address: string | null;
  source: "call" | "email" | "manual";
  scheduled_start: string | null;
  scheduled_end: string | null;
  interim_advice_given: string | null;
  created_at: string;
  customer: CustomerRef | null;
  worker: WorkerRef | null;
}

export interface Call {
  id: string;
  from_number: string | null;
  summary: string | null;
  transcript: string | null;
  recording_url: string | null;
  duration_seconds: number | null;
  ended_reason: string | null;
  job_id: string | null;
  created_at: string;
}

export interface EmailMessage {
  direction: "inbound" | "outbound";
  from_email: string | null;
  body: string;
  created_at: string;
}

export interface Thread {
  id: string;
  subject: string | null;
  status: ThreadStatus;
  job_id: string | null;
  updated_at: string;
  customer: CustomerRef | null;
  messages: EmailMessage[];
}

export interface CustomerSummary extends CustomerRef {
  created_at: string;
  job_count: number;
  last_job_at: string | null;
}

export interface Usage {
  periodStart: Date;
  periodEnd: Date;
  used: number;
  included: number;
  percent: number;
  overage: number;
}

export interface CustomerText {
  send_state?: string;
  kind: string;
  body: string;
  created_at: string;
}

export interface Ctx {
  role?: string;
  multiple?: boolean;
  company: Company;
  preview: boolean;
}
