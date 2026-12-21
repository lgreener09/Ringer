/**
 * Plan definitions. Prices are CAD per month, before tax.
 * Change numbers here and the pricing page, billing page and enforcement all follow.
 */
export type PlanId = "starter" | "pro" | "crew";

export interface Plan {
  id: PlanId;
  name: string;
  priceCad: number;
  includedMinutes: number;
  overagePerMinuteCad: number | null; // null = no overage billing; calls get shortened instead
  maxWorkers: number | null; // null = unlimited
  features: {
    booking: boolean; // AI offers times and books into the calendar
    email: boolean; // inbound email answered
    jobCardsToCrew: boolean; // job texts to workers (otherwise only the owner/on-call)
    liveTransfer: boolean; // emergency calls can be transferred live
    customerTexts: boolean; // confirmations, reminders, on-the-way and review texts to homeowners
    missedCallTextBack: boolean; // text callers who hang up before giving details
  };
  blurb: string;
  bullets: string[];
}

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    id: "starter",
    name: "Starter",
    priceCad: 79,
    includedMinutes: 100,
    overagePerMinuteCad: null,
    maxWorkers: 1,
    features: {
      booking: false,
      email: false,
      jobCardsToCrew: false,
      liveTransfer: true,
      customerTexts: false,
      missedCallTextBack: true,
    },
    blurb: "For owner-operators who just need missed calls caught.",
    bullets: [
      "Answers missed and after-hours calls",
      "Safe next steps for the caller",
      "Urgent job alerts when SMS is enabled",
      "Missed-call text-back",
      "Call summaries and recordings",
      "100 minutes a month",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceCad: 249,
    includedMinutes: 500,
    overagePerMinuteCad: 0.55,
    maxWorkers: 3,
    features: {
      booking: true,
      email: true,
      jobCardsToCrew: true,
      liveTransfer: true,
      customerTexts: true,
      missedCallTextBack: true,
    },
    blurb: "Your full front office: calls and email, booked and dispatched.",
    bullets: [
      "Everything in Starter, 24/7",
      "Books jobs in your Ringer calendar",
      "Answers customer emails",
      "Job cards with address and map to up to 3 crew",
      "Confirmation, reminder and on-the-way texts to customers",
      "Google review requests after the job",
      "500 minutes, then $0.55/min",
    ],
  },
  crew: {
    id: "crew",
    name: "Crew",
    priceCad: 499,
    includedMinutes: 1200,
    overagePerMinuteCad: 0.45,
    maxWorkers: null,
    features: {
      booking: true,
      email: true,
      jobCardsToCrew: true,
      liveTransfer: true,
      customerTexts: true,
      missedCallTextBack: true,
    },
    blurb: "For busy shops running several trucks.",
    bullets: [
      "Everything in Pro",
      "Unlimited crew members",
      "1,200 minutes, then $0.45/min",
      "Priority support",
    ],
  },
};

export const PLAN_ORDER: PlanId[] = ["starter", "pro", "crew"];

export function getPlan(id: string | null | undefined): Plan {
  return PLANS[(id as PlanId) ?? "pro"] ?? PLANS.pro;
}

/** Statuses that keep the service running. */
export function isServiceActive(status: string | null | undefined): boolean {
  return ["pilot", "trialing", "active", "past_due"].includes(status ?? "");
}
