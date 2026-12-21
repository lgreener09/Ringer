import Link from "next/link";
import "./marketing.css";
import { APP_NAME } from "@/lib/env";
import { PLANS, PLAN_ORDER } from "@/lib/plans";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import PilotForm from "./PilotForm";

const DEMO = process.env.NEXT_PUBLIC_DEMO_NUMBER || "";
const DEMO_TEL = DEMO.replace(/[^\d+]/g, "");

function Icon({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const I = {
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  check: "M5 12l5 5L20 7",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  pin: "M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
  msg: "M4 5h16v11H8l-4 4z",
  user: "M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  truck: "M2 6h11v10H2z M13 9h4l4 4v3h-8 M6 18.5a1.5 1.5 0 1 0 0-.01 M17 18.5a1.5 1.5 0 1 0 0-.01",
  file: "M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h7",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7v5l3 2",
};

const TRUST = ["Keep your number", "Local Canadian numbers", "Month to month", "Guided setup"];

const STEPS = [
  {
    n: "1",
    title: "The phone rings at 9:42 PM",
    body: "You're off the clock. Your missed calls forward to Ringer, which picks up on the first ring and tells the caller it's your AI receptionist.",
    card: (
      <div className="mk-mini mk-mini-call">
        <span className="mk-mini-label">Incoming call</span>
        <strong>(416) 555-0142</strong>
        <span className="mk-mini-sub">Answered by Ringer · 0:01</span>
      </div>
    ),
  },
  {
    n: "2",
    title: "Safety first, then the details",
    body: "It walks the caller through safe first steps for the problem, then gets their name, number and address and reads it back.",
    card: (
      <div className="mk-mini">
        <span className="mk-mini-label">Ringer</span>
        <span>Let&apos;s stop the water first. Your main shut-off is usually near the meter. Can you turn it clockwise?</span>
      </div>
    ),
  },
  {
    n: "3",
    title: "The job lands on your phone",
    body: "Review urgent calls in your dashboard. On booking plans, Ringer checks your shop calendar before offering an appointment.",
    card: (
      <div className="mk-mini">
        <span className="mk-tag mk-tag-emergency">Emergency</span>
        <strong>Burst pipe, basement</strong>
        <span className="mk-mini-sub">48 Maple Grove Dr, Brampton</span>
        <span className="mk-mini-link">Open in Maps</span>
      </div>
    ),
  },
  {
    n: "4",
    title: "The customer knows what's next",
    body: "With texting enabled, customers can receive a confirmation, a reminder and an update when your tech heads out.",
    card: (
      <div className="mk-mini mk-mini-sms">
        <span className="mk-mini-label">Text to customer</span>
        <span>Hi Dana, our on-call plumber has your details and will call you shortly.</span>
      </div>
    ),
  },
];

const ROWS = [
  {
    eyebrow: "Dashboard",
    title: "Your whole day on one screen",
    body: "See what came in overnight, what needs a call back, and who's going where, from your phone or the office computer.",
    points: ["Jobs that need you, at the top", "Today's schedule with your crew", "Calls answered and after-hours calls caught this week"],
    img: "/screens/overview.webp",
    alt: "Ringer dashboard overview showing today's calls, an open emergency, and today's schedule",
  },
  {
    eyebrow: "Jobs",
    title: "Every job, with everything you need",
    body: "The customer, the address, what they were told to do, the call recording and transcript, and every text they've received.",
    points: ["Mark on the way, done or cancelled in one tap", "Reassign or reschedule without double-booking", "Add jobs yourself for calls you took"],
    img: "/screens/job.webp",
    alt: "Ringer job page with job details, texts sent to the customer, and crew assignment",
  },
  {
    eyebrow: "Email",
    title: "Emails answered in minutes, not tomorrow",
    body: "Customers who email get a real reply with safe first steps and open times, and they book by replying. Billing questions and complaints come to you.",
    points: ["Replies go out in your shop's name", "Books the time they pick", "Anything unusual lands in your inbox"],
    img: "/screens/email.webp",
    alt: "Ringer email thread where a customer books a water heater repair by replying",
  },
];

const TRADE = [
  { icon: I.shield, title: "A plumbing safety playbook", body: "Shut-off valves, water heaters, sewage, gas smells. It knows what to tell a caller first, and when to tell them to get out and call 911." },
  { icon: I.bolt, title: "Real emergency triage", body: "Urgent requests are flagged for follow-up. Check the dashboard and confirm that someone on your crew has taken the job." },
  { icon: I.pin, title: "Job cards for the truck", body: "Name, number, problem and a one-tap map link, texted to the tech who's going. No app to install." },
  { icon: I.msg, title: "On-the-way texts", body: "Tap one button and the homeowner knows your tech is coming. Fewer “where are you?” calls." },
  { icon: I.file, title: "Your shop, your rules", body: "Your services, your call-out fee, your warranty and your answers to common questions. It never makes up a price." },
  { icon: I.truck, title: "Built around your crew", body: "Add your guys, see who has what, and hand a job to someone else with a text in one step." },
];

const FAQ = [
  { q: "Do I have to change my phone number?", a: "You can keep your number. Ask your carrier about forwarding busy or unanswered calls, voicemail settings and fees. Once your line is ready, test it from another phone." },
  { q: "Is it a real person?", a: "No. It's a virtual receptionist powered by AI that handles calls the way your best dispatcher would. It tells callers up front that they've reached an AI receptionist and that calls are recorded. Your crew still does the work and makes the follow-up calls." },
  { q: "Does it give repair advice?", a: "Only safe, standard first steps: shut off the water, turn off the water heater, stop using the drains, leave if you smell gas. It never diagnoses for certain, never quotes prices beyond your own call-out fee, and always says a technician will assess on site." },
  { q: "What happens in a real emergency?", a: "Ringer flags urgent work in the dashboard. Confirm dispatch directly with your crew. Text alerts depend on activation and delivery." },
  { q: "Is there a contract?", a: "No. It's month to month and you can cancel anytime. The pilot is free for 30 days, no card needed." },
  { q: "Does it work for other trades?", a: "Plumbing is first. Drain and sewer, HVAC and septic are next. If you're in another trade, sign up anyway and we'll let you know." },
  { q: "Does it speak French?", a: "Not yet. French is on the list, mainly for Ottawa-area and Quebec shops." },
];

export default function Home() {
  return (
    <div className="mk">
      <SiteHeader />

      <main>
        {/* ---------- Hero ---------- */}
        <section className="mk-hero">
          <div className="mk-container mk-hero-inner">
            <div className="mk-hero-copy">
              <p className="mk-eyebrow">The AI receptionist for plumbing shops</p>
              <h1>Every shop needs a Ringer.</h1>
              <p className="mk-lead">
                When you&apos;re under a sink, {APP_NAME} answers the calls you can&apos;t. Review each request in your dashboard or let Pro and Crew book open slots on your Ringer calendar.
              </p>
              <div className="mk-cta-row">
                <a href="#pilot" className="mk-btn mk-btn-primary mk-btn-lg">Get a free 30-day pilot</a>
                {DEMO && (
                  <a href={`tel:${DEMO_TEL}`} className="mk-btn mk-btn-ghost mk-btn-lg">
                    <Icon d={I.phone} size={18} /> Call the demo line
                  </a>
                )}
              </div>
              {DEMO && <p className="mk-hero-note">Demo line: <strong>{DEMO}</strong>. Pretend your basement is flooding.</p>}
              <ul className="mk-trust">
                {TRUST.map((x) => (
                  <li key={x}><Icon d={I.check} size={18} />{x}</li>
                ))}
              </ul>
            </div>

            <div className="mk-hero-visual">
              <div className="mk-browser">
                <div className="mk-browser-bar" aria-hidden="true"><span /><span /><span /></div>
                <img src="/screens/overview.webp" width={1440} height={900} alt="Ringer dashboard showing today's calls, an open emergency and today's schedule" />
              </div>
              <div className="mk-phone">
                <img src="/screens/phone-job.webp" width={390} height={844} alt="Ringer on a phone showing an emergency burst pipe job with the customer's address" />
              </div>
            </div>
          </div>
          <p className="mk-container mk-sample-note">Product screens show sample data.</p>
        </section>

        {/* ---------- Problem ---------- */}
        <section className="mk-band">
          <div className="mk-container mk-band-inner">
            <p>
              You&apos;re under a sink, on a roof, or asleep. The homeowner with water coming through the ceiling
              doesn&apos;t leave a voicemail. <strong>They call the next plumber on the list.</strong>
            </p>
          </div>
        </section>

        {/* ---------- How it works ---------- */}
        <section id="how" className="mk-section">
          <div className="mk-container">
            <div className="mk-section-head">
              <p className="mk-eyebrow">How it works</p>
              <h2>From a ringing phone to a booked job, while you&apos;re on another one</h2>
            </div>
            <ol className="mk-flow">
              {STEPS.map((s) => (
                <li key={s.n}>
                  <div className="mk-flow-card">{s.card}</div>
                  <div className="mk-flow-text">
                    <span className="mk-step-num">{s.n}</span>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------- Product rows ---------- */}
        <section className="mk-section mk-section-alt">
          <div className="mk-container mk-rows">
            {ROWS.map((r, i) => (
              <div key={r.title} className={`mk-row${i % 2 ? " mk-row-flip" : ""}`}>
                <div className="mk-row-copy">
                  <p className="mk-eyebrow">{r.eyebrow}</p>
                  <h2>{r.title}</h2>
                  <p className="mk-lead-sm">{r.body}</p>
                  <ul className="mk-points">
                    {r.points.map((p) => (
                      <li key={p}><Icon d={I.check} size={18} />{p}</li>
                    ))}
                  </ul>
                </div>
                <div className="mk-row-shot">
                  <div className="mk-browser">
                    <div className="mk-browser-bar" aria-hidden="true"><span /><span /><span /></div>
                    <img src={r.img} width={1440} height={900} alt={r.alt} loading="lazy" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- Built for trades ---------- */}
        <section className="mk-section">
          <div className="mk-container">
            <div className="mk-section-head">
              <p className="mk-eyebrow">Built for the trades</p>
              <h2>A general answering service takes a message. {APP_NAME} gets the job done.</h2>
              <p className="mk-lead-sm">Made for shops with trucks on the road, not offices with a front desk.</p>
            </div>
            <div className="mk-grid-3">
              {TRADE.map((f) => (
                <div key={f.title} className="mk-feature">
                  <span className="mk-feature-icon"><Icon d={f.icon} /></span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </div>
              ))}
            </div>
            <p className="mk-more"><Link href="/features">See everything {APP_NAME} does →</Link></p>
          </div>
        </section>

        {/* ---------- Pricing ---------- */}
        <section id="pricing" className="mk-section mk-section-alt">
          <div className="mk-container">
            <div className="mk-section-head mk-center">
              <p className="mk-eyebrow">Pricing</p>
              <h2>Simple monthly pricing</h2>
              <p className="mk-lead-sm">Choose a plan by monthly call minutes and crew size. Text features require SMS activation. Pilot shops start with 30 days free.</p>
            </div>
            <div className="mk-pricing">
              {PLAN_ORDER.map((id) => {
                const p = PLANS[id];
                const featured = id === "pro";
                return (
                  <div key={id} className={`mk-price-card${featured ? " mk-price-featured" : ""}`}>
                    {featured && <span className="mk-price-badge">Includes booking</span>}
                    <h3>{p.name}</h3>
                    <p className="mk-price">${p.priceCad}<span>/month</span></p>
                    <p className="mk-price-blurb">{p.blurb}</p>
                    <ul>
                      {p.bullets.map((b) => (
                        <li key={b}><Icon d={I.check} size={16} />{b}</li>
                      ))}
                    </ul>
                    <a href="#pilot" className={`mk-btn ${featured ? "mk-btn-primary" : "mk-btn-ghost"}`}>Request free pilot</a>
                  </div>
                );
              })}
            </div>
            <p className="mk-fineprint mk-center">
              Prices in Canadian dollars, plus tax. Month to month, cancel anytime. <Link href="/features#compare">Compare plans in detail</Link>
            </p>
          </div>
        </section>

        {/* ---------- FAQ ---------- */}
        <section id="faq" className="mk-section">
          <div className="mk-container mk-faq-wrap">
            <div className="mk-section-head">
              <p className="mk-eyebrow">FAQ</p>
              <h2>Questions plumbers ask</h2>
            </div>
            <div className="mk-faq">
              {FAQ.map((f) => (
                <details key={f.q}>
                  <summary>{f.q}</summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Pilot ---------- */}
        <section id="pilot" className="mk-section mk-pilot">
          <div className="mk-container mk-pilot-inner">
            <div className="mk-pilot-copy">
              <p className="mk-eyebrow mk-eyebrow-light">Free 30-day pilot</p>
              <h2>Get a Ringer on your phone line</h2>
              <p>We&apos;re setting up a small group of GTA shops first. We&apos;ll help you set up your shop. Timing depends on number availability and your carrier. No card, no contract.</p>
              <ul>
                <li><Icon d={I.check} size={18} />Your own local number to forward to</li>
                <li><Icon d={I.check} size={18} />Set up for your hours, area, prices and crew</li>
                <li><Icon d={I.check} size={18} />Check your forwarding and greeting before taking calls</li>
              </ul>
              {DEMO && (
                <p className="mk-pilot-demo">
                  Want to hear it first? Call <a href={`tel:${DEMO_TEL}`}>{DEMO}</a>.
                </p>
              )}
            </div>
            <div className="mk-pilot-form">
              <PilotForm />
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />

      {/* Phone-only sticky action bar */}
      <div className="mk-sticky" role="region" aria-label="Quick actions">
        {DEMO && <a href={`tel:${DEMO_TEL}`} className="mk-btn mk-btn-ghost">Call demo</a>}
        <a href="#pilot" className="mk-btn mk-btn-primary">Free pilot</a>
      </div>
    </div>
  );
}
