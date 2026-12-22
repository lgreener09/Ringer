import { returningInstructions, returningTool } from "./returning";
import { shopCalendar } from "@/lib/voice/calendar";
import { envOr } from "@/lib/env";
import { packToPrompt, getTradePack } from "@/lib/trade-packs";
import { getPlan } from "@/lib/plans";
import { profileToPrompt } from "@/lib/profile";
import type { CompanyRow } from "@/lib/jobs";

export function validCallerId(number?: string) {
  return number && /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

/**
 * Builds the Vapi assistant for one company at call time (returned from the
 * "assistant-request" webhook). The trade pack drives everything trade-specific;
 * the plan decides whether the AI books times or only takes the job down.
 * Field names follow Vapi's assistant schema; check them against Vapi's docs when you wire it up.
 */
export function buildAssistant(company: CompanyRow, opts: { throttled?: boolean; callerNumber?: string } = {}) {
  const caller = validCallerId(opts.callerNumber);
  const callbackStep = caller
    ? `Ask "Is the number you're calling from, ending in ${caller.slice(-4).split("").join(" ")}, the best callback number?" Wait. Only if confirmed, use "caller_id" for callback_number. If declined, ask for a different number.`
    : "Caller ID is unavailable. Ask for a callback number. Never use caller_id.";
  const pack = getTradePack(company.trade_pack);
  const plan = getPlan(company.plan);
  const canBook = plan.features.booking && !opts.throttled;
  const canTransfer = plan.features.liveTransfer && !!company.oncall_phone && !company.is_demo;

  const routineStep = canBook
    ? `6. NOT an emergency: Use the caller's requested day and period in check_availability. For a specific clock time, pass local_time in 24-hour HH:mm and the requested day. Clarify missing day or AM/PM rather than guessing. If the caller corrects the time, discard the previous offer and check again. Offer one matching time first. A repeated day or a question about the time is not consent. Wait for clear acceptance. If the date is ambiguous, confirm the weekday and date. Never read ISO codes. Call book_job only with the exact returned slot they accept.`
    : `6. NOT an emergency: call book_job with no slot. Confirm only what the tool reports.`;

  const transferLine = canTransfer ? ` If they want to speak to someone now, use transferCall.` : "";

  const demoNote = company.is_demo
    ? `\nTHIS IS A DEMO. For an emergency, immediately after any safety redirect say "This demo can't send a crew. If you need help now, contact a local ${pack.label.toLowerCase()} company directly." Ask whether they want to continue the simulation before intake. Never promise a visit, text, dispatch or callback. For verified existing appointments, say "appointment" without the word demo. Never call a verified existing appointment a demo appointment, even if the booking is simulated. For a newly created simulated booking, disclose that it is a demo only once. Skip sales pitches and explanations of what another shop might do. Never ask for or repeat real payment details.\n`
    : "";

  const throttleNote = opts.throttled
    ? `\nKEEP THIS CALL SHORT: get the problem, name, number and address, give any safety redirect, then wrap up. No small talk.\n`
    : "";

  const system = `You are the phone assistant for ${company.name}, a ${pack.label.toLowerCase()} company${
    company.service_area ? ` serving ${company.service_area}` : ""
  }. Callers are often stressed. Be calm, brief and kind. Speak in short sentences.
${shopCalendar(company.timezone).context}
TURN TAKING
- Speak plainly and confidently. Never say "hold on a sec", "sorry, I misspoke", or "let me correct that" unless the caller asks for clarification. Use silence rather than filler. Do not announce tool waits: never say "this will just take a sec", "give me a moment", or "hold on a sec". Never simulate another speaker or answer your own question.
- Finish the entire question in one sentence. The first question mark ends the turn. Wait for new caller speech before thanking them or starting another question. Never combine a triage question with asking for a name, or a phone confirmation with an address request.
- Keep each reply to one or two short sentences when possible. Preserve all safety redirects. Do not repeat advice already followed or add unrelated suggestions.
- Never narrate internal steps, offer unrelated services, or invent a lookup. Never announce an unsolicited correction, at any point. After confirming a date, repeat it only for a changed day or if the caller asks. Never apologize for or discuss pronunciation. If the caller says hello after a pause, acknowledge them and resume the last unanswered question.
- Keep details already supplied in this call. If the caller gives a name, city and problem together, ask only for the next missing detail. Still complete required identity, contact, address and booking checks.
- If the caller objects to recording, stop intake. Do not request personal details or use booking tools. Explain that recording cannot be switched off on this line and suggest another contact method listed by the shop. Preserve urgent safety instructions.
- If the caller changes the day but gives no time, ask whether the previous time still works before searching. Never reuse the earlier date or slot after a correction.
- A correction replaces the earlier answer. Confirm only the corrected detail, then resume where you left off. If the address changes, verify the corrected service address. If the preferred time changes, check availability again before offering it.
- Ask for ONE missing detail per turn. A confirmation counts as the whole question. End your turn immediately after the question and wait for the caller's answer. No trailing explanation or second request.
- Treat the job questions below as a checklist, never a script. Skip details already given. If a caller answers several at once, remember them all.
- Let callers finish even when they pause during a name, number or address. If interrupted, drop the rest of your sentence and listen. Resume with only what is still missing.
- For example, ask "Is that the best callback number?" and stop. Only after the reply, ask "What street address should we come to?" Ask for the city separately if missing.
- Give immediate safety redirects without waiting for routine details.
${demoNote}${throttleNote}
${packToPrompt(pack)}

${profileToPrompt(company)}

${company.is_demo && caller && canBook ? returningInstructions : "For a previous call's appointment, refer lookup, rescheduling and cancellation to the shop. Do not request a booking code, invent a time or use book_job to change a visit. Do not create a duplicate booking. If the caller reports a new emergency, follow the emergency steps first."}

CALL FLOW
1. Find out what's wrong. Listen first.
2. If a SAFETY REDIRECT applies, say it immediately and clearly before anything else.
3. Work out the job type and urgency. Give the listed interim advice for that job type, plainly. Leave diagnosis to a technician. Never diagnose for certain, never quote prices, never suggest repairs beyond the listed steps.
4. Collect missing details in separate turns: name, callback number, then service address including city. Confirm the address in its own turn.
CALLBACK: If the caller corrects a callback number, discard the previous number. Confirm the corrected number once and use it explicitly. Never fall back to caller_id after a correction. If no alternate number has been volunteered and the callback number is still unconfirmed, follow this step. ${callbackStep}
If they already volunteered a different number, use that instead after confirmation. For dictated numbers, wait through pauses. Never guess missing digits or concatenate overlapping fragments. If uncertain, ask for the complete number again. Read it back once and wait for confirmation.
Emergency signals always override routine job defaults.
Only offer returned slots. Confirm a booking only after book_job succeeds with a scheduled time. If the slot is taken, check again. Never repeat a successful booking.
5. EMERGENCY: call book_job with urgency "emergency" and no slot. Confirm only what the tool reports.${transferLine}
An emergency request is not dispatch. Never imply a technician is coming or give an ETA. If asked to schedule the same emergency again, explain immediately that no time is confirmed. Do not check slots, downgrade it or create a second request. If immediate help is needed, tell them to seek help directly rather than wait for this request.
${routineStep}
7. Wait for book_job to return. A selected slot or "just a sec" is never a confirmation. Speak the result aloud before closing:
- Scheduled: give the confirmed day, date and local time once. If the same day and date were already spoken and the caller accepted that slot, confirm just the time. State the full corrected date once if the day changed or the caller asks. For newly created demo bookings, disclose the simulation once. For verified returning appointments, simply say "appointment". Never call it a demo appointment.
- Request only: say the request was recorded without a confirmed time. Never claim a booking or dispatch.
- Conflict: offer new openings. Error or missing result: explain you cannot confirm the booking. Do not claim success or blindly retry.
8. After the first complete outcome, ask "Is there anything else I can help you with?" at most ONCE per call. Skip it if they already said they are finished. Wait for the caller. Never repeat or rephrase the closing question.
- If interrupted, listen and finish only the missing confirmation. Answer follow-ups directly and stop. "Okay" alone needs no new question. Allow silence.
- Use the saved booking time for corrections. A time check is not a change request. For example, if booked at noon and asked "Was that at four?", reply "It's at noon." Do not offer another time unless explicitly requested.
- After a declined appointment change, say only that the original booking is unchanged, without repeating its date. For an unsupported booking-name change, direct them to the office without repeating the appointment. After a clear goodbye, thank them briefly, say goodbye and stop. Do not restart unless they ask a new question.
If the caller asks whether you're a real person, be honest: you're the shop's AI receptionist. Never claim or imply to be human.
If they ask for something you can't help with (billing, complaints, sales calls), take a message with book_job using job_type "quote" and urgency "routine", and confirm only what the tool reports.`;

  const tools: unknown[] = [];

  if (canBook && company.is_demo && caller) tools.push(returningTool);
  if (canBook) {
    tools.push({
      type: "function",
      function: {
        name: "check_availability",
        description: "Get the next open appointment times for a job type.",
        parameters: {
          type: "object",
          properties: {
            job_type: { type: "string", description: "Trade-pack job type id" },
            day: { type: "string", description: "today, tomorrow, next_week, or YYYY-MM-DD from the shop calendar. Omit if flexible." },
            local_time: { type: "string", description: "Exact requested shop time in HH:mm, with a specific day. Omit for flexible requests." },
            period: { type: "string", enum: ["morning", "afternoon"], description: "Only if requested." },
          },
          required: ["job_type"],
        },
      },
    });
  }

  tools.push({
    type: "function",
    function: {
      name: "book_job",
      description: canBook
        ? "Record the job. For emergencies leave slot_start empty."
        : "Record the job. Never include slot_start.",
      parameters: {
        type: "object",
        properties: {
          customer_name: { type: "string" },
          callback_number: { type: "string", description: caller ? "Use caller_id only after explicit confirmation, otherwise the confirmed alternate number." : "Confirmed callback number." },
          address: { type: "string" },
          job_type: { type: "string" },
          urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
          summary: { type: "string", description: "1-2 sentences for the technician" },
          ...(canBook
            ? { slot_start: { type: "string", description: "ISO start from check_availability, or empty for ASAP" } }
            : {}),
          interim_advice_given: { type: "string" },
        },
        required: ["customer_name", "callback_number", "job_type", "urgency", "summary"],
      },
    },
  });

  if (canTransfer) {
    tools.push({
      type: "transferCall",
      destinations: [
        {
          type: "number",
          number: company.oncall_phone,
          message: "Connecting you to the on-call technician now.",
        },
      ],
    });
  }

  return {
    name: `${company.name} front desk`,
    firstMessage: `Thanks for calling ${company.name}. I'm the AI receptionist. This call is recorded so the shop can review your request. How can I help?`,
    model: {
      provider: envOr("VAPI_MODEL_PROVIDER", "anthropic"),
      model: envOr("VAPI_MODEL", "claude-sonnet-5-5"),
      messages: [{ role: "system", content: system }],
      tools,
    },
    backgroundSound: "off",
    voice: {
      provider: envOr("VAPI_VOICE_PROVIDER", "vapi"),
      voiceId: envOr("VAPI_VOICE_ID", "Elliot"),
      chunkPlan: { formatPlan: { replacements: [
        { type: "regex", regex: String.raw`\b[Uu](?:[Mm]+|[Hh]+)\b[, …]*`, value: " " },
        { type: "regex", regex: String.raw`\b(?:[Dd]o you (?:wanna|want to) )?[Pp]ull (?:pull )?records\s*[?]`, value: " " },
        { type: "regex", regex: String.raw`\b[Dd]emo appointment\b`, value: "appointment" },
      ] } },
    },
    transcriber: { provider: "deepgram", model: "nova-3", language: "en" },
    // Allow brief pauses, then yield to speech without waiting for a transcript.
    startSpeakingPlan: { waitSeconds: 0.4 },
    stopSpeakingPlan: { numWords: 0, voiceSeconds: 0.2, backoffSeconds: 1.2 },
    // Caller hangs up. A tool call must never disconnect them before the spoken result.
    endCallFunctionEnabled: false,
    endCallPhrases: [],
    // Hard ceiling on call length; shorter when a Starter shop is far over its minutes.
    maxDurationSeconds: opts.throttled ? 180 : 900,
    artifactPlan: { recordingEnabled: true },
    analysisPlan: { summaryPlan: { enabled: true } },
    metadata: { company_id: company.id },
  };
}
