import { addDays, addMinutes, subMinutes, subDays, startOfDay, addHours } from "date-fns";
import type { Call, Company, CustomerSummary, Job, Thread, WorkerRef } from "./types";
import { formatInTimeZone } from "date-fns-tz";
const fmt = (iso: string) => formatInTimeZone(new Date(iso), "America/Toronto", "EEE MMM d, h:mm a");

/**
 * Sample data for demo mode (DASHBOARD_PREVIEW=1). Times are built relative to
 * "now" so the demo always looks live. Nothing here touches the database.
 */

export const PREVIEW_COMPANY: Company = {
  id: "preview",
  name: "Maple Leaf Plumbing",
  slug: "maple-leaf-demo",
  trade_pack: "plumbing",
  timezone: "America/Toronto",
  service_area: "Brampton, Mississauga, Etobicoke",
  business_hours: {
    mon: ["08:00", "17:00"],
    tue: ["08:00", "17:00"],
    wed: ["08:00", "17:00"],
    thu: ["08:00", "17:00"],
    fri: ["08:00", "17:00"],
    sat: ["09:00", "13:00"],
    sun: null,
  },
  ai_phone_number: "+16475550100",
  owner_phone: "+14165550199",
  oncall_phone: "+14165550123",
  reply_from_name: "Sam at Maple Leaf Plumbing",
  subscription_status: "trialing",
  plan: "pro",
  current_period_start: subDays(new Date(), 12).toISOString(),
  stripe_customer_id: null,
  stripe_subscription_id: null,
  is_demo: true,
  services_offered: "Leaks and burst pipes, drain cleaning, water heaters (tank and tankless), sump pumps, toilet and faucet installs, basement bathroom rough-ins",
  services_not_offered: "No septic systems, no commercial buildings, no gas line work",
  pricing_policy: "$120 service call fee, credited toward the repair. We don't give quotes over the phone.",
  payment_methods: "Debit, credit card, e-transfer",
  warranty: "1 year on labour, manufacturer warranty on parts",
  emergency_notes: "Any leak in a condo unit above another unit",
  faq: [
    { q: "Do you work weekends?", a: "Saturdays 9 to 1. Emergencies any time." },
    { q: "Do you install tankless water heaters?", a: "Yes, and we can remove the old tank." },
  ],
  text_confirmations: true,
  text_reminders: true,
  text_on_the_way: true,
  text_review_requests: true,
  google_review_url: "https://g.page/r/maple-leaf-plumbing-demo/review",
  missed_call_textback: true,
  weekly_report: true,
  terms_version: "2026-11-28",
  terms_accepted_at: new Date().toISOString(),
};

export const PREVIEW_WORKERS: WorkerRef[] = [
  { id: "w1", name: "Mike T.", phone: "+14165550123", active: true },
  { id: "w2", name: "Jordan P.", phone: "+16475550144", active: true },
];

const C = {
  dana: { id: "c1", name: "Dana Reid", phone: "+14165550142", email: null },
  sam: { id: "c2", name: "Sam Kaur", phone: "+19055550187", email: "sam.kaur@example.com" },
  priya: { id: "c3", name: "Priya Mehta", phone: "+16475550119", email: null },
  tom: { id: "c4", name: "Tom Okafor", phone: "+14165550166", email: "tom.okafor@example.com" },
  lin: { id: "c5", name: "Lin Zhao", phone: "+19055550133", email: "lin.zhao@example.com" },
  ray: { id: "c6", name: "Ray Dubois", phone: "+16475550171", email: null },
};

function build() {
  const now = new Date();
  const today = startOfDay(now);
  const at = (dayOffset: number, hour: number, min = 0) => addMinutes(addHours(addDays(today, dayOffset), hour), min).toISOString();

  const jobs: Job[] = [
    {
      id: "j1", status: "new", urgency: "emergency", job_type: "burst_pipe",
      summary: "Pipe burst in basement ceiling, water spraying. Customer shut off the main. Water near the furnace, not the panel.",
      address: "48 Maple Grove Dr, Brampton", source: "call", scheduled_start: null, scheduled_end: null,
      interim_advice_given: "Shut off the main valve, keep clear of outlets, move valuables, take photos.",
      created_at: subMinutes(now, 38).toISOString(), customer: C.dana, worker: PREVIEW_WORKERS[0],
    },
    {
      id: "j2", status: "scheduled", urgency: "urgent", job_type: "water_heater",
      summary: "Gas water heater, about 12 years old, leaking from the bottom. Cold supply shut off.",
      address: "12 Orchard Cres, Mississauga", source: "email", scheduled_start: at(0, 13), scheduled_end: at(0, 16),
      interim_advice_given: "Turn off the cold supply on top, set the gas control to OFF, don't drain it.",
      created_at: subMinutes(now, 60 * 15).toISOString(), customer: C.sam, worker: PREVIEW_WORKERS[0],
    },
    {
      id: "j3", status: "dispatched", urgency: "urgent", job_type: "drain_backup",
      summary: "Floor drain backing up after heavy rain overnight. Told to stop using water.",
      address: "301 Queen St W, Toronto", source: "call", scheduled_start: at(0, 10), scheduled_end: at(0, 11, 30),
      interim_advice_given: "Stop using water in the house, no chemical drain cleaners.",
      created_at: subMinutes(now, 60 * 20).toISOString(), customer: C.priya, worker: PREVIEW_WORKERS[1],
    },
    {
      id: "j4", status: "scheduled", urgency: "routine", job_type: "toilet",
      summary: "Upstairs toilet running constantly. Not the only toilet in the house.",
      address: "77 Birchmount Rd, Etobicoke", source: "call", scheduled_start: at(1, 9), scheduled_end: at(1, 10),
      interim_advice_given: "Turn off the valve behind the toilet.",
      created_at: subMinutes(now, 60 * 26).toISOString(), customer: C.tom, worker: PREVIEW_WORKERS[1],
    },
    {
      id: "j5", status: "scheduled", urgency: "routine", job_type: "fixture_install",
      summary: "Install new kitchen faucet. Customer already has the fixture.",
      address: "9 Lakeview Ave, Mississauga", source: "email", scheduled_start: at(2, 14), scheduled_end: at(2, 15, 30),
      interim_advice_given: null,
      created_at: subMinutes(now, 60 * 30).toISOString(), customer: C.lin, worker: PREVIEW_WORKERS[0],
    },
    {
      id: "j6", status: "done", urgency: "routine", job_type: "quote",
      summary: "Quote for basement bathroom rough-in.",
      address: "220 Main St N, Brampton", source: "call", scheduled_start: at(-2, 11), scheduled_end: at(-2, 12),
      interim_advice_given: null,
      created_at: subDays(now, 4).toISOString(), customer: C.ray, worker: PREVIEW_WORKERS[0],
    },
  ];

  const calls: Call[] = [
    {
      id: "k1", from_number: C.dana.phone, job_id: "j1", duration_seconds: 214, ended_reason: "assistant-ended-call",
      summary: "Emergency: burst pipe in basement. Walked the caller through shutting off the main. On-call plumber texted.",
      transcript: "Ringer: Thanks for calling Maple Leaf Plumbing. Just so you know, you've reached our AI receptionist, and this call is recorded. What's going on?\nCaller: There's water spraying from a pipe in my basement!\nRinger: Okay, let's stop the water first. Your main shut-off is usually where the water line comes in, near the meter. Can you turn that valve clockwise?\nCaller: Okay, it stopped.\nRinger: Good. Is any water near outlets or the electrical panel?\nCaller: No, just near the furnace.\nRinger: Thanks. I'm texting our on-call plumber now. Can I get your name and the address?",
      recording_url: null, created_at: subMinutes(now, 41).toISOString(),
    },
    {
      id: "k2", from_number: C.priya.phone, job_id: "j3", duration_seconds: 168, ended_reason: "assistant-ended-call",
      summary: "Floor drain backing up after rain. Booked today 10:00 AM.",
      transcript: null, recording_url: null, created_at: subMinutes(now, 60 * 20).toISOString(),
    },
    {
      id: "k3", from_number: "+19055550100", job_id: null, duration_seconds: 52, ended_reason: "customer-ended-call",
      summary: "Caller asked about invoice from last month. Message taken for the owner.",
      transcript: null, recording_url: null, created_at: subMinutes(now, 60 * 22).toISOString(),
    },
    {
      id: "k4", from_number: C.tom.phone, job_id: "j4", duration_seconds: 131, ended_reason: "assistant-ended-call",
      summary: "Running toilet, routine. Booked tomorrow 9:00 AM.",
      transcript: null, recording_url: null, created_at: subMinutes(now, 60 * 26).toISOString(),
    },
    {
      id: "k5", from_number: "+18005550111", job_id: null, duration_seconds: 18, ended_reason: "customer-ended-call",
      summary: "Sales call (merchant services). No action needed.",
      transcript: null, recording_url: null, created_at: subDays(now, 2).toISOString(),
    },
  ];

  const threads: Thread[] = [
    {
      id: "t1", subject: "Invoice question", status: "needs_human", job_id: null, updated_at: subMinutes(now, 90).toISOString(),
      customer: C.lin,
      messages: [
        { direction: "inbound", from_email: C.lin.email, created_at: subMinutes(now, 90).toISOString(),
          body: "Hi, I was charged twice for the drain cleaning last month. Can someone look into this?" },
      ],
    },
    {
      id: "t2", subject: "Water heater leaking", status: "booked", job_id: "j2", updated_at: subMinutes(now, 60 * 14).toISOString(),
      customer: C.sam,
      messages: [
        { direction: "inbound", from_email: C.sam.email, created_at: subMinutes(now, 60 * 15).toISOString(),
          body: "Our water heater is leaking from the bottom. Can someone come out soon?" },
        { direction: "outbound", from_email: null, created_at: subMinutes(now, 60 * 15 - 1).toISOString(),
          body: "Hi Sam, sorry to hear that. Until we get there: turn off the cold water valve on top of the tank and set the gas control to OFF. Please don't try to drain it, the water can be scalding.\n\nWe can come tomorrow at 1:00 PM, the day after at 9:00 AM, or later that week at 2:00 PM. Just reply with the one that works.\n\nSam at Maple Leaf Plumbing\n\n--\nSent by Maple Leaf Plumbing's AI receptionist. Reply to this email and our team will see it." },
        { direction: "inbound", from_email: C.sam.email, created_at: subMinutes(now, 60 * 14).toISOString(),
          body: "Tomorrow at 1 please. 12 Orchard Cres, Mississauga." },
        { direction: "outbound", from_email: null, created_at: subMinutes(now, 60 * 14 - 1).toISOString(),
          body: "You're booked for tomorrow at 1:00 PM at 12 Orchard Cres. Mike will text when he's on the way.\n\nSam at Maple Leaf Plumbing\n\n--\nSent by Maple Leaf Plumbing's AI receptionist. Reply to this email and our team will see it." },
      ],
    },
    {
      id: "t3", subject: "Kitchen faucet install", status: "booked", job_id: "j5", updated_at: subMinutes(now, 60 * 29).toISOString(),
      customer: C.lin,
      messages: [
        { direction: "inbound", from_email: C.lin.email, created_at: subMinutes(now, 60 * 30).toISOString(),
          body: "Looking to get a new kitchen faucet installed. I already bought it." },
      ],
    },
  ];

  const customers: CustomerSummary[] = Object.values(C).map((c, i) => {
    const theirs = jobs.filter((j) => j.customer?.id === c.id);
    return {
      ...c,
      created_at: subDays(now, 10 + i).toISOString(),
      job_count: theirs.length,
      last_job_at: theirs.map((j) => j.created_at).sort().pop() ?? null,
    };
  });

  const texts = [
    { job_id: "j1", kind: "emergency_ack", created_at: subMinutes(now, 37).toISOString(),
      body: "Hi Dana, this is Maple Leaf Plumbing. Our on-call plumber has your details and will call you shortly. Reply STOP to opt out." },
    { job_id: "j2", kind: "confirmation", created_at: subMinutes(now, 60 * 14 - 1).toISOString(),
      body: `Hi Sam, you're booked with Maple Leaf Plumbing for ${fmt(at(0, 13))} at 12 Orchard Cres, Mississauga. To change it, just call us. Reply STOP to opt out.` },
    { job_id: "j3", kind: "confirmation", created_at: subMinutes(now, 60 * 20 - 2).toISOString(),
      body: `Hi Priya, you're booked with Maple Leaf Plumbing for ${fmt(at(0, 10))} at 301 Queen St W, Toronto. To change it, just call us. Reply STOP to opt out.` },
    { job_id: "j3", kind: "on_the_way", created_at: subMinutes(now, 50).toISOString(),
      body: "Hi Priya, Jordan from Maple Leaf Plumbing is on the way now." },
    { job_id: "j4", kind: "confirmation", created_at: subMinutes(now, 60 * 26 - 2).toISOString(),
      body: `Hi Tom, you're booked with Maple Leaf Plumbing for ${fmt(at(1, 9))} at 77 Birchmount Rd, Etobicoke. To change it, just call us. Reply STOP to opt out.` },
    { job_id: "j6", kind: "review_request", created_at: subDays(now, 2).toISOString(),
      body: "Hi Ray, thanks for choosing Maple Leaf Plumbing. If you have a minute, a quick Google review helps us a lot: https://g.page/r/maple-leaf-plumbing-demo/review Reply STOP to opt out." },
  ];

  return { jobs, calls, threads, customers, texts };
}

export function previewData() {
  return build();
}
