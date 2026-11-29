import plumbing from "../../trade-packs/plumbing.json";

/**
 * A trade pack is everything trade-specific: job types, safe interim advice,
 * emergency signals and safety redirects. The rest of the app is trade-agnostic.
 * To add a trade: drop a new JSON file in /trade-packs and register it below.
 */
export type Urgency = "emergency" | "urgent" | "routine";

export interface JobType {
  id: string;
  label: string;
  default_urgency: Urgency;
  duration_minutes: number;
  questions: string[];
  interim_advice: string[];
}

export interface TradePack {
  id: string;
  label: string;
  worker_title: string;
  safety_redirects: { trigger: string; say: string }[];
  job_types: JobType[];
  emergency_signals: string[];
}

const PACKS: Record<string, TradePack> = {
  plumbing: plumbing as TradePack,
};

export function getTradePack(id: string): TradePack {
  const pack = PACKS[id];
  if (!pack) throw new Error(`Unknown trade pack: ${id}`);
  return pack;
}

export function listTradePacks(): { id: string; label: string }[] {
  return Object.values(PACKS).map((p) => ({ id: p.id, label: p.label }));
}

export function getJobType(pack: TradePack, jobTypeId: string | null | undefined): JobType {
  return pack.job_types.find((j) => j.id === jobTypeId) ?? pack.job_types[pack.job_types.length - 1];
}

/** Compact text version of a pack, used inside AI prompts. */
export function packToPrompt(pack: TradePack): string {
  const jobs = pack.job_types
    .map(
      (j) =>
        `- ${j.id} (${j.label}); default urgency: ${j.default_urgency}; ask: ${j.questions.join(" / ")}` +
        (j.interim_advice.length ? `\n  interim advice: ${j.interim_advice.join(" | ")}` : ""),
    )
    .join("\n");
  const safety = pack.safety_redirects.map((s) => `- If ${s.trigger}: "${s.say}"`).join("\n");
  return [
    `TRADE: ${pack.label}`,
    `EMERGENCY SIGNALS: ${pack.emergency_signals.join("; ")}`,
    `SAFETY REDIRECTS (always take priority over booking):\n${safety}`,
    `JOB TYPES:\n${jobs}`,
  ].join("\n\n");
}
