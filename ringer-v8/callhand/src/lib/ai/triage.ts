import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { env, envOr } from "@/lib/env";
import { packToPrompt, type TradePack } from "@/lib/trade-packs";
import type { Slot } from "@/lib/scheduling";

let anthropic: Anthropic | null = null;
function ai() {
  if (!anthropic) anthropic = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  return anthropic;
}

export const EmailDecision = z.object({
  urgency: z.enum(["emergency", "urgent", "routine"]),
  job_type: z.string(),
  summary: z.string().describe("One or two sentences a tradesperson can read in the truck"),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
  address: z.string().nullable(),
  // What to do with this email:
  //  "reply"   – answer, give interim advice, ask for missing info and/or offer slots
  //  "book"    – customer clearly accepted one of the offered slots (and we have an address)
  //  "escalate"– out of scope, angry, billing dispute, not a service request, or anything unsafe to automate
  action: z.enum(["reply", "book", "escalate"]),
  chosen_slot_start: z.string().nullable().describe("ISO start of the accepted slot, copied exactly from OFFERED SLOTS"),
  reply_body: z.string().describe("Plain-text email reply to send (empty if action is escalate)"),
  interim_advice: z.string().nullable(),
});
export type EmailDecision = z.infer<typeof EmailDecision>;

interface TriageInput {
  pack: TradePack;
  companyName: string;
  serviceArea: string | null;
  signOffName: string;
  thread: { direction: "inbound" | "outbound"; body: string }[];
  offeredSlots: Slot[];
  freshSlots: Slot[];
  profile: string;
}

function systemPrompt(i: TriageInput): string {
  return `You are the front-office assistant for ${i.companyName}, a ${i.pack.label.toLowerCase()} company${
    i.serviceArea ? ` serving ${i.serviceArea}` : ""
  }. You read customer emails and decide what to do. You never diagnose with certainty, never quote prices, and never tell a customer to attempt a repair beyond the safe interim steps listed for that job type. Safety redirects always come first.

${packToPrompt(i.pack)}

${i.profile}

RULES
- Classify urgency using the job type default, raised to "emergency" if any emergency signal is present.
- Interim advice: only use advice listed for the job type (reworded plainly is fine). Say a technician will assess on arrival.
- Emergencies: Never claim anyone was alerted or promise a call, dispatch or arrival. Do not offer slots. action="book", chosen_slot_start=null, and include phone/address if you have them, otherwise action="reply" asking for phone and address first.
- Non-emergencies: if address or phone is missing, ask for it. Offer the AVAILABLE SLOTS by their labels and ask them to reply with the one that works.
- If the customer accepts one of the OFFERED SLOTS (previously sent), set action="book" and chosen_slot_start to that slot's exact ISO start, and leave reply_body empty. Only the server confirms a saved booking. Never imply a visit is booked in a reply.
- Anything that isn't a service request (sales pitches, invoices, complaints, legal) → action="escalate".
- Reply in the customer's language if they didn't write in English. Plain text, short, warm, no markdown. Sign off as "${i.signOffName}, ${i.companyName}".
- Output ONLY a JSON object matching the schema. No prose around it.`;
}

function userPrompt(i: TriageInput): string {
  const fmt = (s: Slot[]) => (s.length ? s.map((x) => `- ${x.label} → ${x.start}`).join("\n") : "(none)");
  const thread = i.thread.map((m) => `[${m.direction === "inbound" ? "CUSTOMER" : "US"}]\n${m.body}`).join("\n\n---\n\n");
  return `OFFERED SLOTS (sent earlier in this thread):\n${fmt(i.offeredSlots)}

AVAILABLE SLOTS (fresh, offer these if needed):\n${fmt(i.freshSlots)}

EMAIL THREAD (oldest first):\n${thread}

Return JSON with keys: urgency, job_type, summary, customer_name, customer_phone, address, action, chosen_slot_start, reply_body, interim_advice.`;
}

/** Decide how to handle the latest email in a thread. Throws if the model returns invalid JSON. */
export async function triageEmail(input: TriageInput): Promise<EmailDecision> {
  const res = await ai().messages.create({
    model: envOr("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
    max_tokens: 1500,
    system: systemPrompt(input),
    messages: [{ role: "user", content: userPrompt(input) }],
  });
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => ("text" in b ? b.text : ""))
    .join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = EmailDecision.parse(JSON.parse(json));

  // Guardrail: a booked slot must be one we actually offered.
  if (parsed.action === "book" && parsed.chosen_slot_start) {
    const ok = input.offeredSlots.some((s) => s.start === parsed.chosen_slot_start);
    if (!ok) return { ...parsed, action: "escalate", chosen_slot_start: null, reply_body: "" };
  }
  return parsed;
}
