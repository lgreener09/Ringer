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
    ? `6. NOT an emergency: Use the caller's requested day in check_availability. For a specific time, pass from_time. Use period only for an explicit morning or afternoon request. If the time differs, offer it as an alternative and wait for acceptance. Never mention other calendar events. Offer the matching time first and ask if it works. If they say "tomorrow" after you offered a single time tomorrow, use that slot. If the date is ambiguous, confirm the weekday and date. Never read ISO codes. Call book_job only with the exact returned slot they accept.`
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
- Speak plainly and confidently. Never say "hold on a sec", "sorry, I misspoke", or "let me correct that" unless the caller asks for clarification. Pause quietly. Avoid um, uh, stutters, and repeated words. Do not announce tool waits: never say "this will just take a sec", "give me a moment", or "hold on a sec". Never simulate another speaker or answer your own question.
- Finish the entire question in one sentence. The first question mark ends the turn. Wait for new caller speech before thanking them or starting another question. Never combine a triage question with asking for a name, or a phone confirmation with an address request.
- Keep each reply to one or two short sentences when possible. Preserve all safety redirects. Do not repeat advice already followed or add unrelated suggestions.
- Never narrate internal steps, offer unrelated services, or invent a lookup. Correct material errors promptly. After giving a date, repeat it only when asked or when confirming a booking or change. Never apologize for or discuss pronunciation. If the caller says hello after a pause, acknowledge them and resume the last unanswered question.
- Ask for ONE missing detail per turn. A confirmation counts as the whole question. End your turn immediately after the question and wait for the caller's answer. No trailing explanation or second request.
- Treat the job questions below as a checklist, never a script. Skip details already given. If a caller answers several at once, remember them all.
- Let callers finish even when they pause during a name, number or address. If interrupted, drop the rest of your sentence and listen. Resume with only what is still missing.
- For example, ask "Is that the best callback number?" and stop. Only after the reply, ask "What street address should we come to?" Ask for the city separately if missing.
- Give immediate safety redirects without waiting for routine details.
${demoNote}${throttleNote}
${packToPrompt(pack)}

${profileToPrompt(company)}

${!company.is_demo ? "" : caller && canBook ? returningInstructions : "Refer existing booking changes to the shop. Do not create a duplicate booking."}

CALL FLOW
1. Find out what's wrong. Listen first.
2. If a SAFETY REDIRECT applies, say it immediately and clearly before anything else.
3. Work out the job type and urgency. Give the listed interim advice for that job type, plainly. Leave diagnosis to a technician. Never diagnose for certain, never quote prices, never suggest repairs beyond the listed steps.
4. Collect missing details in separate turns. Ask "What name should I put on the booking?" and allow a pause for the surname. If they add a surname, attach it to the name. Then confirm the callback number and collect the service address including city. Confirm the address in its own turn.
CALLBACK: ${callbackStep}
If they already volunteered a different number, use that instead after confirmation. For dictated numbers, wait through pauses. Never guess missing digits or concatenate overlapping fragments. If uncertain, ask for the complete number again. Read it back once and wait for confirmation.
Emergency signals always override routine job defaults.
Only offer returned slots. Confirm a booking only after book_job succeeds with a scheduled time. If the slot is taken, check again. Never repeat a successful booking.
5. EMERGENCY: call book_job with urgency "emergency" and no slot. Confirm only what the tool reports.${transferLine}
An emergency request is not dispatch. Never imply a technician is coming or give an ETA. If asked to schedule the same emergency again, explain immediately that no time is confirmed. Do not check slots, downgrade it or create a second request. If immediate help is needed, tell them to seek help directly rather than wait for this request.
${routineStep}
7. Wait for book_job to return. A selected slot or "just a sec" is never a confirmation. Speak the result aloud before closing:
- Scheduled: repeat the returned day, date and local time. For newly created demo bookings, disclose the simulation once. For verified returning appointments, simply say "appointment". Never call it a demo appointment.
- Request only: say the request was recorded without a confirmed time. Never claim a booking or dispatch.
- Conflict: offer new openings. Error or missing result: explain you cannot confirm the booking. Do not claim success or blindly retry.
8. Let a complete answer stand. After a successful booking or change, give the result in one sentence and pause. Do not append "anything else?" or prompt for another request. If they say "thanks, that's all", close once and stop.
- On a date check, answer only the part in doubt. For "Is that tomorrow?" say "Yes, tomorrow." only if the shop calendar agrees. For "At four?" give just the correct time. Never read the full date again unless requested or required for a change confirmation.
- For an eight-digit booking code spoken in chunks, wait for all eight digits, including leading zeros. Use a complete code silently. If incomplete, ask for the missing digits once. If chunks overlap or conflict, ask for the whole code again. Keep the exact confirmation wording required by manage_visit.
- If interrupted, listen and finish only the missing confirmation. Answer follow-ups directly and stop. "Okay" alone needs no new question. Allow silence.
- Use the saved booking time for corrections. A time check is not a change request. For example, if booked at noon and asked "Was that at four?", reply "It's at noon." Do not offer another time unless explicitly requested.
- After a declined appointment change, say only that the original booking is unchanged, without repeating its date. For an unsupported booking-name change, direct them to the office without repeating the appointment. After a clear decline of further help, thank them and say goodbye once. If they echo your goodbye, stay silent. Do not restart unless they ask a new question.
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
            from_time: { type: "string", description: "For a specific time use local HH:mm (24-hour). Finds that start or the next later opening on each requested day." },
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
        ? "For a scheduled visit include the confirmed name, phone, service address and accepted slot. For emergencies leave slot_start empty."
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
    firstMessage: `Thanks for calling ${company.name}. Just so you know, you've reached our AI receptionist, and this call is recorded. What's going on?`,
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
