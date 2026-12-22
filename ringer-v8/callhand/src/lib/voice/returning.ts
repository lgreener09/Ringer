import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CompanyRow } from "@/lib/jobs";
import { findOpenSlots } from "@/lib/scheduling";
import { getJobType, getTradePack } from "@/lib/trade-packs";
import { getPlan } from "@/lib/plans";
import { shopCalendar } from "./calendar";
import { bookingCode, digitsFor, normalizedName, phoneKey, phoneVariants } from "./identity";

export type Speech = { role?: string; message?: string; content?: string; result?: unknown };
type Args = Record<string, string>;
const denied = "I couldn't verify that request. Ask the shop for help. Do not disclose records or create a replacement job.";
export const returningTool = {
  type: "function",
  function: {
    name: "manage_visit",
    description: "Verify an existing appointment. Never guess credentials. For changes, first prepare then commit after explicit confirmation of the exact change.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["lookup", "repeat_issue", "options", "move", "cancel"] },
        name: { type: "string", description: "Name supplied by caller" },
        code: { type: "string", description: "Eight digits supplied by caller, including leading zeros" },
        day: { type: "string", description: "For options: same_day (existing appointment date), today, tomorrow, next_week or YYYY-MM-DD" },
        local_time: { type: "string", description: "For options with a specific day or same_day, use the corrected local HH:mm. Omit if flexible." },
        time_only: { type: "boolean", description: "For lookup when the caller asks only for their booked time." },
        period: { type: "string", enum: ["morning", "afternoon"] },
        direction: { type: "string", enum: ["earlier", "later", "any"], description: "For options: earlier or later than the existing appointment, if caller specifies" },
        slot: { type: "string", description: "For move: exact ISO start from options" },
        commit: { type: "boolean", description: "True only after a fresh yes to the move question or the exact cancellation phrase" },
      },
      required: ["name", "code", "action"],
    },
  },
};

export const returningInstructions = `
RETURNING CALLERS (after immediate safety redirects, before routine intake)
For an existing appointment or recurring issue, collect their booking name and eight-digit booking code. Ask only for what is missing, one detail per turn. Reuse exact answers already supplied for this visit in this call. Use manage_visit with the caller's exact answers. Never hint at a match, name, phone, address or time before verification. Missing code or different phone: refer to the shop. Never use book_job to change a visit.
For an inquiry use lookup. If they only want to check the time, set time_only=true and say just the verified time. Never treat a time check as a move. For a repeat problem use repeat_issue and ask whether it is the same issue. Recheck current safety and urgency. Only start a new intake if they explicitly want a separate job.
When asked to reschedule, use options with the requested day. For a specific time pass local_time in 24-hour HH:mm. If the caller corrects the time, discard the previous choice and search again with the correction. Drop any superseded direction or period. Clarify only the missing detail. Offer the closest alternative first and wait for a choice. For "that Monday", "the same day", or "that day", pass day="same_day" so the server resolves the verified appointment date; do not guess a date. If the caller asks for earlier or later, pass direction earlier or later to options; do not offer a time that is later when they requested earlier. Offer the matching openings first, even if there is only one. If the caller asks for more times, describe the other options already returned; if none, say that is the only matching opening. Do not propose a move until they choose a specific opening. Once chosen, call move without commit for the chosen ISO slot. Whenever the tool returns a move question, ask it exactly once, word for word. Never speak internal fields or ask for numbers to move. STOP. Only after a direct yes to that question, call move with the exact proposed slot and commit true. A correction, question or refusal never counts. If they change their mind, leave the appointment alone. If the check fails, offer a fresh proposal.
Never say "demo appointment" to the caller; simply say "appointment". The demo restriction is internal. Never offer to change the booking name: manage_visit does not support renaming. If asked, explain briefly that the shop must update it. Do not imply the name was changed. For verified appointments, speak dates only from the tool response, never reconstruct dates from memory. Use the date phrase provided by the tool verbatim. Use the authoritative tool date once, naturally. Do not comment on pronunciation, restate dates without being asked, or attempt a self-correction. If the caller already knows the date, prefer "your original appointment" instead of repeating it. Do not introduce a weekday or calendar date not returned by the tool. Say booking codes in two groups of four digits, one digit at a time, and never guess or alter digits. Keep the conversation natural and concise: acknowledge the request once, use short sentences, and avoid repetitive "just a sec", "give me a moment", and "correcting myself" filler. Do not narrate internal tool calls or repeat tool metadata. If no openings match, say there are no matching openings and ask whether another day works. Do not repeatedly self-correct or restate an appointment unless the caller requests it. After a declined move, respond ONLY "No problem. Your original appointment is unchanged." Do not restate its date or time. If the caller asks to rename the booking, respond ONLY "The office can help update the booking name." Never add appointment details to either answer. When the caller says they are finished, thank them and say goodbye immediately. Do not re-open a resolved topic, announce a correction, or volunteer a date. NEVER say "demo", "I misspoke", "let me say that date", "I need to fix one thing", or "sorry for the confusion". Never generate a date from prior conversational memory. After a caller declines a move, do not mention the date again unless explicitly asked. When asked only for the original time, answer only with the time. After goodbye, say goodbye and stop without any correction.\nFor cancellation use cancel without commit. Read the returned cancellation request exactly, without the internal reference, and STOP. Only after the caller speaks that phrase in a separate turn repeat cancel with commit true. Only confirm a change after explicit tool success. Never promise texts or a real dispatch.`;

function spokenDate(iso: string, timeZone: string, timeOnly = false) {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "long", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(date);
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  const day = Number(part("day"));
  const minute = part("minute");
  const time = minute === "00" ? part("hour") : `${part("hour")}:${minute}`;
  if (timeOnly) return `${time} ${part("dayPeriod")}`;
  return `${part("weekday")}, ${part("month")} ${day}, at ${time} ${part("dayPeriod")}`;
}

// Compare the actual readback, allowing TTS to spell out day numbers and hours.
function words(text: unknown) {
  const ordinals = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second twenty-third twenty-fourth twenty-fifth twenty-sixth twenty-seventh twenty-eighth twenty-ninth thirtieth thirty-first".split(" ");
  const hours = "one two three four five six seven eight nine ten eleven twelve".split(" ");
  return normalizedName(text).replace(/([0-9]+)(?:st|nd|rd|th)\b/g, "$1")
    .replace(/\b(twenty|thirty)[ -](\w+)\b/g, "$1-$2")
    .replace(/\b[a-z-]+\b/g, w => {
      const n = Math.max(ordinals.indexOf(w), hours.indexOf(w));
      return n < 0 ? w : String(n + 1);
    }).replace(/:00\b/g, "").replace(/[\s,.?]/g, "");
}

function confirmationTurns(messages: Speech[]) {
  // Only trust the most recent server result followed by one question and one answer.
  // An empty transcript may be an interrupted answer. Never skip it to
  // recover an older yes or cancellation phrase.
  const turns = messages.filter(m => ["user","bot","assistant","tool","tool_call_result"].includes(m.role ?? ""));
  if (turns.length < 3) return null;
  const [tool, bot, user] = turns.slice(-3);
  if (!["tool", "tool_call_result"].includes(tool.role ?? "") ||
      !["bot", "assistant"].includes(bot.role ?? "") || user.role !== "user") return null;
  const result = String(tool.result ?? tool.content ?? tool.message ?? "");
  return {result,bot,user};
}

// Only the final, standalone receipt from the exact tool response counts.
function hasReceipt(result: string, reference: string) {
  const tokens = result.trim().split(/\s+/);
  return tokens.at(-1) === reference &&
    tokens.filter(token => /^(move|cancel)-ref=/.test(token)).length === 1;
}

function confirmedMove(messages: Speech[], question: string, receipts: string[]) {
  const turns = confirmationTurns(messages);
  if (!turns) return false;
  const {result,bot,user} = turns;
  if (!receipts.some(r => hasReceipt(result, "move-ref=" + r))) return false;
  if (words(bot.message ?? bot.content) !== words(question)) return false;
  return /^(yes|yep|yeah)( please| that works| that's correct| go ahead)?[.!]*$/.test(
    normalizedName(user.message ?? user.content).replace(/,/g, "").replace(/’/g, "'"));
}

export async function manageVisit(company: CompanyRow, args: Args, caller: string | undefined,
  callId: string | undefined, messages: Speech[] = [], now = new Date()) {
  const phone = phoneKey(caller), name = normalizedName(args.name);
  const code = typeof args.code === "string" ? args.code.replace(/[ -]/g, "") : "";
  if (!company.is_demo || !getPlan(company.plan).features.booking || !callId || !phone || !name || !/^\d{8}$/.test(code)) return denied;
  const db = supabaseAdmin();
  const people = await db.from("customers").select("id, name")
    .eq("company_id", company.id).in("phone", phoneVariants(phone));
  if (people.error) return denied;
  const ids = people.data.filter(p => normalizedName(p.name) === name).map(p => p.id);
  if (!ids.length) return denied;
  const visits = await db.from("jobs")
    .select("id, customer_id, status, urgency, job_type, scheduled_start, scheduled_end")
    .eq("company_id", company.id).in("customer_id", ids).eq("source", "call");
  if (visits.error) return denied;
  const matches = visits.data.filter(j => bookingCode(company.id, j.id, phone) === code);
  if (matches.length !== 1) return denied;
  const job = matches[0];
  const type = getJobType(getTradePack(company.trade_pack), job.job_type);
  if (args.action === "repeat_issue") {
    return `Verified visit for ${type.label}. Ask if this is the same issue. No new job created.`;
  }
  const start = Date.parse(job.scheduled_start);
  const current = Number.isFinite(start) ? spokenDate(job.scheduled_start, company.timezone) : "";
  // A legacy appointment in the repeated fall hour cannot be identified
  // unambiguously by a spoken local date and time alone.
  if (job.status === "scheduled" && start > +now && [-1, 1].some(h =>
    spokenDate(new Date(start + h * 3600000).toISOString(), company.timezone) === current))
    return "That local hour occurs twice. Contact the shop to verify the appointment. No change.";
  if (args.action === "lookup") {
    return job.status === "scheduled" && current && start > +now
      ? `Verified appointment: ${String(args.time_only) === "true" ? spokenDate(job.scheduled_start, company.timezone, true) : current}.`
      : `Verified job status: ${job.status}. No upcoming scheduled time to confirm.`;
  }
  if (job.status !== "scheduled" || job.urgency === "emergency" || !(start > +now))
    return "This visit cannot be changed by phone. Contact the shop.";
  const duration = (Date.parse(job.scheduled_end) - start) / 60000;
  if (!(duration > 0 && duration <= 1440)) return denied;
  const { days, monday } = shopCalendar(company.timezone, now);
  const slots = (firstDay: number, last: number, period?: string, direction?: string) =>
    findOpenSlots(company, duration, { now, excludeJobId: job.id, firstDay, days: last, period,
      max: args.local_time ? 26 : 4, onePerDay: !direction && firstDay !== last,
      ...(direction === "earlier" ? { before: job.scheduled_start } : {}),
      ...(direction === "later" ? { after: job.scheduled_start } : {}),
    });
  const minute = Math.floor(+now / 60000);
  const sameLocalDay = (target: string) =>
    shopCalendar(company.timezone, new Date(start)).days[0].key ===
    shopCalendar(company.timezone, new Date(target)).days[0].key;
  function proposal(target: string) {
    const question = `Should I move your appointment from ${spokenDate(job.scheduled_start, company.timezone, sameLocalDay(target))} to ${spokenDate(target, company.timezone)}?`;
    const receipts = [minute, minute - 1].map(bucket => digitsFor("move", [
      company.id, callId!, phone, job.id, job.scheduled_start, job.scheduled_end, job.urgency, target, String(bucket),
    ], 12));
    return { question, receipts, prompt: `No change yet. Ask exactly: "${question}" Wait for yes. Internal only: slot=${target} move-ref=${receipts[0]}` };
  }
  if (args.action === "options") {
    if (args.day != null && (typeof args.day !== "string" || !args.day.trim()))
      return "Clarify which day to check. No change.";
    if (args.period != null && !["morning", "afternoon"].includes(args.period))
      return "Clarify AM or PM. No change.";
    if (args.direction != null && !["earlier", "later", "any"].includes(args.direction))
      return "Clarify whether the caller wants earlier or later. No change.";
    const day = args.day === "same_day"
      ? shopCalendar(company.timezone, new Date(start)).days[0].key : args.day;
    const first = !day || day === "today" ? 0 : day === "tomorrow" ? 1
      : day === "next_week" ? monday : days.findIndex(d => d.key === day);
    if (first < 0) return "Ask for a day within the next two weeks.";
    const requested = args.local_time;
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone: company.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    const dates = new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    const dateKey = (iso: string) => dates.format(new Date(iso));
    if (requested != null) {
      if (!day || day === "next_week") return "Clarify which day to check. No change.";
      if (typeof requested !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(requested))
        return "Clarify the local time. No change.";
      if (args.period && args.period !== (requested < "12:00" ? "morning" : "afternoon"))
        return "Clarify AM or PM. No change.";
      if (days[first].key === shopCalendar(company.timezone, new Date(start)).days[0].key) {
        const booked = local.format(start);
        if (requested === booked)
          return `Already booked for ${spokenDate(job.scheduled_start, company.timezone, true)}. No change.`;
        if ((args.direction === "earlier" && requested > booked) ||
            (args.direction === "later" && requested < booked))
          return "Clarify whether the caller wants an earlier or later time. No change.";
      }
    }
    const available = await slots(first, day === "next_week" ? monday + 6 : day ? first : 5, args.period,
      args.direction === "earlier" || args.direction === "later" ? args.direction : undefined);
    const seen = new Set([start]);
    const candidates = available.filter(slot => {
      const time = Date.parse(slot.start);
      if (!Number.isFinite(time) || time <= +now || seen.has(time)) return false;
      if (requested && dateKey(slot.start) !== days[first].key) return false;
      seen.add(time);
      return args.direction === "earlier" ? time < start : args.direction === "later" ? time > start : true;
    });
    const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
    if (requested) {
      const distance = (iso: string) => Math.abs(minutes(local.format(new Date(iso))) - minutes(requested));
      candidates.sort((a,b) => distance(a.start) - distance(b.start) || Date.parse(a.start) - Date.parse(b.start));
    }
    const exact = !!requested && candidates.length > 0 && local.format(new Date(candidates[0].start)) === requested;
    const offers = candidates.slice(0, requested ? (exact ? 1 : 2) : 3);
    const prefix = requested && !exact ? "Requested time unavailable. " : "";
    // Offer availability first; only ask for move confirmation after the caller selects a slot.
    // This prevents a simple availability question from becoming an unsolicited move proposal.
    if (offers.length === 1) return `${prefix}No change yet. One matching opening: ${spokenDate(offers[0].start, company.timezone)} = ${offers[0].start}. Ask whether the caller wants this time. If yes, call move with commit=false to prepare the exact confirmation question.`;
    return offers.length ? prefix + "No change yet. Offer: " + offers.map((s,i) => {
      const repeatDay = i > 0 && dateKey(s.start) === dateKey(offers[i-1].start);
      return spokenDate(s.start, company.timezone, repeatDay) + " = " + s.start;
    }).join("; ")
      : "No matching time. Original booking unchanged.";
  }
  const action = args.action;
  if (action !== "move" && action !== "cancel") return denied;
  const last = [...messages].reverse().find(m => ["user", "bot", "assistant"].includes(m.role ?? ""));
  const spoken = last?.role === "user" ? normalizedName(last.message ?? last.content) : "";
  if (String(args.commit) === "true" && /^(?:no|nope|no,? thanks|no,? thank you|leave it(?: as (?:is|it is))?|keep it (?:as is|the same)|never mind|nevermind|keep (?:my|the) (?:original )?(?:appointment|booking)|no,? keep (?:my|the) (?:original )?(?:appointment|booking))[.!]*$/.test(spoken)) {
    return 'No change. Say only "Your original appointment is unchanged."';
  }
  let target = "";
  if (action === "move") {
    const time = Date.parse(args.slot);
    if (!Number.isFinite(time) || time === start) return "Choose a different opening. No change.";
    const key = shopCalendar(company.timezone, new Date(time)).days[0].key;
    const d = days.findIndex(day => day.key === key);
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: company.timezone, hour: "2-digit", hourCycle: "h23" }).format(time));
    if (d < 0 || !(await findOpenSlots(company, duration, { now, excludeJobId: job.id, firstDay: d, days: d,
      period: hour < 12 ? "morning" : "afternoon", max: 100, onePerDay: false })).some(s => s.start === args.slot))
      return "That time is unavailable. Check options again. Original booking unchanged.";
    target = args.slot;
  }
  if (target) {
    const offer = proposal(target);
    if (String(args.commit) !== "true") return offer.prompt;
    if (!confirmedMove(messages, offer.question, offer.receipts))
      return "No change. Ask for a fresh confirmation before trying again.";
  } else {
    const challenges = [minute, minute - 1].map(bucket => {
      const fields = [company.id, callId!, phone, job.id, job.scheduled_start, job.scheduled_end, job.urgency, String(bucket)];
      const digits = digitsFor("confirm", fields, 4);
      const reference = "cancel-ref=" + digitsFor("confirm", [...fields, "receipt"], 12);
      const request = `To cancel the appointment for ${current}, please say "cancel ${digits.split("").join(" ")}".`;
      return {digits, reference, request};
    });
    if (String(args.commit) !== "true")
      return `No change yet. ${challenges[0].request} Wait for a new reply. Internal only: ${challenges[0].reference}`;
    // Fail closed when Vapi does not provide caller speech. Never trust a model-supplied yes.
    if (last?.role !== "user") return "No change. Wait for explicit spoken confirmation.";
    if (spoken.includes("?")) return "No change. Clarify whether the caller wants to cancel.";
    const reply = spoken.replace(/[ .,!-]/g, "");
    const turns = confirmationTurns(messages);
    const readback = (value: unknown) => words(value).replace(/["“”]/g, "");
    if (!turns || !challenges.some(({digits, reference, request}) =>
      hasReceipt(turns.result, reference) && reply === "cancel" + digits &&
      readback(turns.bot.message ?? turns.bot.content) === readback(request)))
      return "No change. Ask for a fresh confirmation before trying again.";
  }
  const patch = target ? { scheduled_start: target, scheduled_end: new Date(Date.parse(target) + duration * 60000).toISOString() }
    : { status: "cancelled" };
  const changed = await db.from("jobs").update(patch).eq("company_id", company.id)
    .eq("id", job.id).eq("customer_id", job.customer_id).eq("status", "scheduled")
    .eq("scheduled_start", job.scheduled_start).eq("scheduled_end", job.scheduled_end)
    .eq("urgency", job.urgency).eq("source", "call").select("id").maybeSingle();
  if (target && changed.error?.code === "23P01")
    return "That opening was just taken. Original booking unchanged. Check options again.";
  if (changed.error || changed.data?.id !== job.id) return "Could not confirm a change. Look up the visit again.";
  return target ? `Appointment moved to ${spokenDate(target, company.timezone, sameLocalDay(target))}.` : "Appointment cancelled.";
}
