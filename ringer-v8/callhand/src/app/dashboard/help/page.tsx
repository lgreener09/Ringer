import Link from "next/link";
import { PageHead } from "../ui";

const GUIDES: { q: string; a: React.ReactNode }[] = [
  {
    q: "How do I turn Ringer on?",
    a: (
      <>Ask your phone carrier for &ldquo;call forwarding when busy or unanswered&rdquo; to your Ringer number. It&apos;s in <Link href="/dashboard/settings#phone">Settings</Link>. Your customers keep calling the number they already have.</>
    ),
  },
  {
    q: "What does a customer hear?",
    a: "A greeting with your business name, a note that they've reached your AI receptionist and the call is recorded, then questions about the problem. It gives safe first steps, gets their name, number and address, and books a time or flags an emergency.",
  },
  {
    q: "What happens with an emergency?",
    a: "Your on-call phone gets a text right away with the address and a map link. If the caller wants to talk to someone, the call can be transferred to you live.",
  },
  {
    q: "A job says \"Call back\". What does that mean?",
    a: "It wasn't given a time: either an emergency, or a request outside your booking hours. Call the customer, then book a time on the job page.",
  },
  {
    q: "How do I move or cancel a job?",
    a: "Open the job. Use Reschedule to pick a new time, or Cancel job. To hand it to someone else, change Assigned to and tick \"Text them the job details\".",
  },
  {
    q: "Why is an email in \"Needs you\"?",
    a: "Ringer answers service requests itself. Billing questions, complaints, sales pitches and anything unusual come to you instead. Reply from the email page.",
  },
  {
    q: "What if I'm running low on minutes?",
    a: (
      <>You get a text at 80% and 100%. The meter is on <Link href="/dashboard">Overview</Link> and <Link href="/dashboard/billing">Plan &amp; billing</Link>.</>
    ),
  },
];

export default function Help() {
  return (
    <div className="stack-lg" style={{ maxWidth: 820 }}>
      <PageHead title="Help" sub="Quick answers. Still stuck? Text or email us and a real person will help." />
      <div className="stack">
        {GUIDES.map((g) => (
          <details key={g.q} className="card">
            <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 28 }}>{g.q}</summary>
            <p style={{ margin: "10px 0 0", color: "var(--ink-2)" }}>{g.a}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
