import { shopCalendar } from "@/lib/voice/calendar";
import { addMinutes } from "date-fns";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { supabaseAdmin } from "@/lib/supabase/admin";

export interface Slot {
  start: string; // ISO UTC
  end: string; // ISO UTC
  label: string; // human label in the company's timezone, e.g. "Tue Nov 24, 10:00 AM"
}

interface CompanyHours {
  id: string;
  timezone: string;
  business_hours: Record<string, [string, string] | null>;
}

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/**
 * Find open slots inside business hours over the next `days` days, skipping
 * anything that overlaps an existing scheduled job. V1 treats the shop as one
 * crew; per-worker calendars and Google/Outlook calendar sync come later.
 */
export async function findOpenSlots(
  company: CompanyHours,
  durationMinutes: number,
  opts: { days?: number; max?: number; stepMinutes?: number; now?: Date; excludeJobId?: string; firstDay?: number; period?: string; after?: string; before?: string; onePerDay?: boolean } = {},
): Promise<Slot[]> {
  const days = opts.days ?? 5;
  const max = opts.max ?? 3;
  const step = opts.stepMinutes ?? 60;
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 ||
      !Number.isInteger(days) || days < 0 || !Number.isInteger(max) || max < 1 ||
      !Number.isInteger(step) || step < 1) {
    throw new Error("Invalid booking search window");
  }
  const now = opts.now ?? new Date();
  const tz = company.timezone;

  const calendar = shopCalendar(tz, now);
  // A shop day can last 25 hours. Use the final local date, independent
  // of the server's time zone and the time the search started.
  const lastDay = calendar.days[Math.min(days, calendar.days.length - 1)];
  const horizon = fromZonedTime(lastDay.key + "T23:59:59.999", tz);
  const { data: jobs, count, error } = await supabaseAdmin()
    .from("jobs")
    .select("id, scheduled_start, scheduled_end", { count: "exact" })
    .eq("company_id", company.id)
    .in("status", ["scheduled", "dispatched"])
    .gte("scheduled_end", now.toISOString())
    .lte("scheduled_start", horizon.toISOString());

  // Never advertise availability when the booking database cannot be read.
  // Failing open here can double-book a customer.
  if (error) throw error;
  if (!Array.isArray(jobs)) throw new Error("Missing booking calendar");
  // A truncated result could hide an occupied interval.
  if (count !== jobs.length) throw new Error("Incomplete booking calendar");
  // Postgres timestamptz includes an explicit offset. Never let Date infer
  // server-local time or roll an impossible calendar day into another month.
  function instant(value: unknown) {
    const match = typeof value === "string" &&
      /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if (!match || typeof value !== "string") throw new Error("Invalid busy interval");
    const day = new Date(match[1] + "T00:00:00Z");
    if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== match[1]) throw new Error("Invalid busy interval");
    return new Date(value);
  }
  // Check before excluding the current visit. Two copies could conceal
  // conflicting intervals even when the returned count looks complete.
  const seen = new Set<string>();
  for (const job of jobs) {
    if (!job?.id) continue;
    if (seen.has(job.id)) throw new Error("Duplicate booking calendar row");
    seen.add(job.id);
  }
  const busy = jobs
    .filter((j) => !opts.excludeJobId || j.id !== opts.excludeJobId)
    .map((j) => {
      const start = instant(j.scheduled_start);
      const end = instant(j.scheduled_end);
      if (!(start < end)) {
        throw new Error("Invalid busy interval");
      }
      return [start, end] as const;
    });

  const slots: Slot[] = [];
  const earliest = addMinutes(now, 60); // at least an hour's notice

  for (let d = opts.firstDay ?? 0; d <= days && d < calendar.days.length && slots.length < max; d++) {
    const localDay = calendar.days[d];
    const hours = company.business_hours[DAY_KEYS[localDay.index]];
    if (!hours) continue;

    const dateStr = localDay.key;
    const open = fromZonedTime(`${dateStr}T${hours[0]}:00`, tz);
    const close = fromZonedTime(`${dateStr}T${hours[1]}:00`, tz);

    const noon = fromZonedTime(`${dateStr}T12:00:00`, tz);
    for (let start = open; addMinutes(start, durationMinutes) <= close && slots.length < max; start = addMinutes(start, step)) {
      const end = addMinutes(start, durationMinutes);
      if (opts.period === "morning" && start >= noon) break;
      if (opts.period === "afternoon" && start < noon) continue;
      if (opts.excludeJobId && jobs?.some(j => j.id === opts.excludeJobId && new Date(j.scheduled_start).getTime() === +start)) continue;
      if (start < earliest) continue;
      if (opts.after && +start <= Date.parse(opts.after)) continue;
      if (opts.before && +start >= Date.parse(opts.before)) continue;
      if (busy.some(([bs, be]) => start < be && end > bs)) continue;
      // A nonexistent opening time can be normalized backwards in spring.
      // Check actual wall time before offering a visit to the caller.
      const wall = formatInTimeZone(start, tz, "yyyy-MM-dd HH:mm");
      if (wall < dateStr + " " + hours[0] ||
          formatInTimeZone(end, tz, "yyyy-MM-dd HH:mm") > dateStr + " " + hours[1]) continue;
      // Neither occurrence of a repeated hour is unambiguous when spoken.
      if (formatInTimeZone(addMinutes(start, -60), tz, "yyyy-MM-dd HH:mm") === wall ||
          formatInTimeZone(addMinutes(start, 60), tz, "yyyy-MM-dd HH:mm") === wall) continue;
      slots.push({
        start: start.toISOString(),
        end: end.toISOString(),
        label: formatInTimeZone(start, tz, "EEE MMM d, h:mm a"),
      });
      // Spread offers out: at most one slot per day keeps the choice simple for customers.
      if (opts.onePerDay !== false) break;
    }
  }
  return slots;
}

/** True if no scheduled/dispatched job overlaps [start, start + duration). */
export async function isSlotFree(companyId: string, startIso: string, durationMinutes: number): Promise<boolean> {
  const start = new Date(startIso);
  if (!Number.isFinite(start.getTime()) || !Number.isInteger(durationMinutes) || durationMinutes <= 0) return false;
  const end = addMinutes(start, durationMinutes);
  if (!Number.isFinite(end.getTime())) return false;
  const { count, error } = await supabaseAdmin()
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .in("status", ["scheduled", "dispatched"])
    .lt("scheduled_start", end.toISOString())
    .gt("scheduled_end", start.toISOString());
  // A failed count query must not be interpreted as an empty calendar.
  return !error && count !== null && count !== undefined && count === 0 && start > new Date();
}

export function formatLocal(iso: string, tz: string): string {
  return formatInTimeZone(new Date(iso), tz, "EEE MMM d, h:mm a");
}
