import Link from "next/link";
import "../marketing.css";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import { APP_NAME } from "@/lib/env";
import { PLANS, PLAN_ORDER } from "@/lib/plans";

export const metadata = {
  title: `Everything ${process.env.NEXT_PUBLIC_APP_NAME || "Ringer"} does`,
  description: "Every feature: phone answering, email replies, booking, crew job texts, dashboard, plans and privacy.",
};


const GROUPS: { id: string; title: string; lead: string; items: [string, string][] }[] = [
  {
    id: "calls",
    title: "Phone answering",
    lead: "Picks up when you can't, day or night, and handles the caller like your best dispatcher.",
    items: [
      ["Answers 24/7", "Missed calls, after-hours, weekends and holidays."],
      ["Keeps your number", "Works through call forwarding. Customers call the number they already know."],
      ["Honest from the first second", "Every call starts with your business name and lets the caller know they've reached your AI receptionist and that the call is recorded."],
      ["Safety first", "Gas smell, water near the electrical panel or sewage with someone feeling ill: it tells the caller what to do and who to call before anything else."],
      ["Safe next steps", "Plain first steps for the problem, like shutting off the main or turning off the water heater. It never diagnoses for certain or quotes prices."],
      ["Sorts the urgent from the routine", "Every call is marked emergency, urgent or routine so you know what to deal with first."],
      ["Gets the details right", "Name, callback number and service address, with the address read back to the caller."],
      ["Live transfer", "An emergency caller who needs a person can be put straight through to your on-call phone."],
      ["Takes messages", "Billing questions, complaints and sales calls become a message for you instead of a job."],
      ["Summary, transcript and recording", "Read the gist in seconds, or listen to the whole call."],
    ],
  },
  {
    id: "email",
    title: "Email answering",
    lead: "On email plans, customers can choose an opening by replying to your shop.",
    items: [
      ["Your own job address", "Forward your business email to it, or put it on your website."],
      ["Automated replies", "With the same safe next steps as the phone line, and open times to book."],
      ["Books by reply", "The customer answers with the time that suits them and the job lands on your schedule."],
      ["Sent from your shop", "Replies go out in your shop's name and are signed the way you choose."],
      ["Knows what not to answer", "Invoices, complaints, sales pitches and anything unusual go to your Inbox for you to handle."],
      ["Ignores robots", "Newsletters and auto-replies are skipped, so there are no reply loops."],
    ],
  },
  {
    id: "dispatch",
    title: "Booking and dispatch",
    lead: "Booking plans turn calls into scheduled jobs. Your shop decides who to send.",
    items: [
      ["Books inside your hours", "Routine jobs go into open slots during the hours you set. Emergencies go to on-call any time."],
      ["Calendar checks", "Connect Google Calendar to check for busy events on your primary calendar when booking."],
      ["Right-sized appointments", "Each type of job gets its own length: a running toilet is shorter than a water heater."],
      ["Job cards by text", "Customer, phone, problem, address and a one-tap map link, texted to whoever is going."],
      ["Emergencies jump the line", "Flagged for follow-up, with on-call alerts when texting is enabled."],
      ["Owner summaries", "A one-line text to you for every new job, wherever you are."],
      ["Weekly results", "Every Monday: calls answered, after-hours calls caught, jobs booked and emergencies handled."],
    ],
  },
  {
    id: "texts",
    title: "Texts to your customers",
    lead: "Homeowners know what's happening without calling you to ask.",
    items: [
      ["Missed-call text-back", "If a caller hangs up before giving their details, they get a text inviting them to call back."],
      ["Booking confirmations", "The time and address by text as soon as a job is booked or moved."],
      ["Day-before reminders", "Fewer no-answers at the door and fewer wasted trips."],
      ["On-the-way texts", "Tap \u201cMark on the way\u201d and the customer gets a text with your tech's first name."],
      ["Google review requests", "Optional: a short thank-you with your review link when you mark a job done."],
      ["Easy opt-out", "The first text to each customer says how to stop. Only service texts, never marketing."],
    ],
  },
  {
    id: "dashboard",
    title: "Your dashboard",
    lead: "One place to see everything, on your phone or computer.",
    items: [
      ["Overview", "Calls today, new jobs, open emergencies, minutes used, and what needs you right now."],
      ["Jobs", "Open, today, upcoming and done, with search. Mark on the way or done, reschedule, reassign, cancel."],
      ["Add jobs yourself", "For calls you took, walk-ins and repeat customers. Assign a crew member from the job page."],
      ["Calls", "Every answered call with its summary, and whether it became a job or a message."],
      ["Inbox", "Emails that need a person, with reply from the dashboard."],
      ["Customers", "Everyone who called or emailed, with their full history of jobs, calls and emails."],
      ["Crew", "Add the people who get job texts, see who has what, and pause someone's texts."],
      ["Settings", "Business name, service area, booking hours, and which phones get emergencies and summaries."],
    ],
  },
  {
    id: "billing",
    title: "Plans and billing",
    lead: "Simple monthly pricing with no surprises.",
    items: [
      ["Free 30-day pilot", "Guided setup for your shop. No card needed."],
      ["Month to month", "No contract. Change or cancel your plan anytime."],
      ["Minute alerts", "A text at 80% and 100% of your monthly minutes, with a meter in the dashboard."],
      ["Card and invoices", "Update your card and download invoices yourself."],
      ["Canadian dollars", "Priced in CAD, plus applicable tax."],
    ],
  },
  {
    id: "privacy",
    title: "Privacy and trust",
    lead: "Built in Ontario, with Canadian privacy law in mind.",
    items: [
      ["Clear notice on every call", "Callers always know the call is recorded and answered by an AI receptionist, not a person."],
      ["Number availability", "Ask about local number options for your area during setup."],
      ["Your data stays yours", "We never sell customer details or use them for our own marketing."],
      ["Privacy policy", "Written for PIPEDA. Customers can ask to see or delete their information."],
    ],
  },
];

const SOON = [
  "Sync with Google Calendar and Outlook",
  "French on calls and emails",
  "Drain and sewer, HVAC and septic trades",
  "Mobile app for your crew",
];

const ROWS: { label: string; cell: (id: (typeof PLAN_ORDER)[number]) => string }[] = [
  { label: "Monthly price", cell: (id) => `$${PLANS[id].priceCad}` },
  { label: "Minutes included", cell: (id) => PLANS[id].includedMinutes.toLocaleString("en-CA") },
  {
    label: "Extra minutes",
    cell: (id) => (PLANS[id].overagePerMinuteCad === null ? "Calls kept short" : `$${PLANS[id].overagePerMinuteCad!.toFixed(2)}/min`),
  },
  { label: "Answers calls 24/7", cell: () => "Yes" },
  { label: "Safe next steps and emergency texts", cell: () => "Yes" },
  { label: "Live transfer to on-call", cell: (id) => (PLANS[id].features.liveTransfer ? "Yes" : "No") },
  { label: "Summaries, transcripts and recordings", cell: () => "Yes" },
  { label: "Books jobs into your schedule", cell: (id) => (PLANS[id].features.booking ? "Yes" : "No") },
  { label: "Answers customer emails", cell: (id) => (PLANS[id].features.email ? "Yes" : "No") },
  { label: "Job texts to your crew", cell: (id) => (PLANS[id].features.jobCardsToCrew ? "Yes" : "To you only") },
  { label: "Missed-call text-back", cell: (id) => (PLANS[id].features.missedCallTextBack ? "Yes" : "No") },
  { label: "Confirmation, reminder and on-the-way texts", cell: (id) => (PLANS[id].features.customerTexts ? "Yes" : "No") },
  { label: "Google review requests", cell: (id) => (PLANS[id].features.customerTexts ? "Yes" : "No") },
  { label: "Weekly results text", cell: () => "Yes" },
  { label: "Crew members", cell: (id) => (PLANS[id].maxWorkers === null ? "Unlimited" : String(PLANS[id].maxWorkers)) },
  { label: "Dashboard with jobs, calls and customers", cell: () => "Yes" },
  { label: "Priority support", cell: (id) => (id === "crew" ? "Yes" : "No") },
];

export default function Features() {
  return (
    <div className="mk">
      <SiteHeader current="features" />

      <main>
        <section className="mk-section mk-features-hero">
          <div className="mk-container">
            <h1>Everything {APP_NAME} does</h1>
            <p className="mk-lead">Start with phone answering. Compare plans for scheduling, email and crew updates. Texts require messaging setup and are disabled in the demo.</p>
            <nav className="mk-jump" aria-label="Jump to section">
              {GROUPS.map((g) => (
                <a key={g.id} href={`#${g.id}`}>{g.title}</a>
              ))}
              <a href="#compare">Compare plans</a>
            </nav>
          </div>
        </section>

        {GROUPS.map((g, i) => (
          <section key={g.id} id={g.id} className={`mk-section mk-fgroup${i % 2 ? " mk-section-alt" : ""}`}>
            <div className="mk-container mk-fgroup-inner">
              <div>
                <h2>{g.title}</h2>
                <p className="mk-lead-sm">{g.lead}</p>
              </div>
              <ul className="mk-flist">
                {g.items.map(([t, d]) => (
                  <li key={t}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                    <div>
                      <strong>{t}</strong>
                      <span>{d}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ))}

        <section className="mk-section mk-section-alt">
          <div className="mk-container">
            <h2>Coming next</h2>
            <p className="mk-lead-sm">On the way, in roughly this order. Pilot shops help decide what comes first.</p>
            <ul className="mk-soon">
              {SOON.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
        </section>

        <section id="compare" className="mk-section">
          <div className="mk-container">
            <h2>Compare plans</h2>
            <p className="mk-lead-sm">Every plan starts with a free 30-day pilot. Text features require messaging setup.</p>
            <div className="mk-table-wrap">
              <table className="mk-table">
                <thead>
                  <tr>
                    <th scope="col"><span className="mk-sr">Feature</span></th>
                    {PLAN_ORDER.map((id) => (
                      <th key={id} scope="col" className={id === "pro" ? "mk-col-featured" : undefined}>
                        {PLANS[id].name}
                        {id === "pro" && <span className="mk-th-tag">Most shops</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((r) => (
                    <tr key={r.label}>
                      <th scope="row">{r.label}</th>
                      {PLAN_ORDER.map((id) => {
                        const v = r.cell(id);
                        return (
                          <td key={id} className={`${id === "pro" ? "mk-col-featured " : ""}${v === "Yes" ? "mk-yes" : v === "No" ? "mk-no" : ""}`}>
                            {v === "Yes" ? <span aria-label="Included">✓</span> : v === "No" ? <span aria-label="Not included">–</span> : v}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mk-fineprint">Prices in Canadian dollars per month, plus applicable tax. Month to month, cancel anytime.</p>
            <div className="mk-cta-row">
              <Link href="/#pilot" className="mk-btn mk-btn-primary mk-btn-lg">Get a free 30-day pilot</Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
