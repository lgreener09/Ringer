# RINGER phone provider contingency — pilot only

Twilio business verification remains pending. Do not purchase a number, transfer a customer's phone line, enable SMS, request paid calls or open a subscription without approval.

## Alternative voice transport
Vapi documents importing Telnyx and DIDWW numbers and bringing a SIP trunk. Telnyx is the first candidate to evaluate because its number ordering and SIP routing are documented. This is a candidate, not an activated provider or a guarantee of Canadian number availability or approval timing.

- Vapi phone options: https://docs.vapi.ai/phone-calling
- Vapi SIP: https://docs.vapi.ai/advanced/sip/sip-trunk
- Telnyx number requirements: https://developers.telnyx.com/docs/numbers/phone-numbers/getting-started
- Telnyx SIP connections: https://developers.telnyx.com/docs/voice/sip-trunking/get-started

## Safe configuration
1. Confirm available Canadian local numbers, voice/SMS capabilities, business verification requirements, pricing and forwarding compatibility. No order yet.
2. In a separate Vapi test assistant and Ringer-Test tenant, keep current Twilio mappings unchanged. Import only an approved test number; configure the same authenticated call webhook and associate the number with the intended test company.
3. Preserve caller identity where supported; ensure routing never falls back to another business. Keep emergency email escalation enabled and clearly label SMS unavailable until an independent messaging integration is verified. Voice provider import alone does not replace Twilio SMS or its delivery callbacks.
4. Use simulated webhook events and synthetic records before any live call. Do not send customer texts, forward calls, or claim emergency transfers work until verified.
5. Verify normal appointment, repeat request, conflicting slot, emergency, hang-up, unknown number, incorrect tenant, replay and provider outage. For each, verify exactly one job or alert where appropriate; review the dashboard and outbox status.
6. When authorized for a single live pilot call, confirm inbound audio, caller ID, handoff, booking and failure recovery. Keep the company's existing line as the fallback and use reversible forwarding. Only switch pilot routing after sign-off.

## Launch gate
Do not advertise fully operational phone/SMS service until the chosen carrier's approved number, call routing, emergency escalation and delivery monitoring work end to end. Customer onboarding may collect configuration during verification, but must not promise activation. Keep previous forwarding settings documented for rollback.