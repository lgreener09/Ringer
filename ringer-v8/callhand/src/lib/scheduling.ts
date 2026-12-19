import { calendarBusy } from "@/lib/google/busy";
import { shopCalendar } from "@/lib/voice/calendar";
import { addDays, addMinutes } from "date-fns";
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
 * Find open slots inside business hours over the next `days` days, excluding
 * active jobs and Busy events on the connected primary calendar.
 */
export async function findOpenSlots(
  company: CompanyHours,
  durationMinutes: number,
  opts: { days?: number; max?: number; stepMinutes?: number; now?: Date; excludeJobId?: string; firstDay?: number; period?: string; fromTime?: string; after?: string; before?: string; onePerDay?: boolean } = {},
): Promise<Slot[]> {
  const days = opts.days ?? 5;
  const max = opts.max ?? 3;
  const step = opts.stepMinutes ?? 60;
  if (!Number.isFinite(step) || step < 1 || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return [];
  const now = opts.now ?? new Date();
  const tz = company.timezone;

  if (opts.fromTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(opts.fromTime)) return [];
  const calendar = shopCalendar(tz, now);
  const horizon = addDays(now, days + 1);
  const { data: jobs, error } = await supabaseAdmin()
    .from("jobs")
    .select("id, scheduled_start, scheduled_end")
    .eq("company_id", company.id)
    .in("status", ["scheduled", "dispatched"])
    .gte("scheduled_end", now.toISOString())
    .lte("scheduled_start", horizon.toISOString());

  // Never advertise availability when the booking database cannot be read.
  // Failing open here can double-book a customer.
  if (error) throw error;
  const busy = (jobs ?? [])
    .filter((j) => (!opts.excludeJobId || j.id !== opts.excludeJobId) && j.scheduled_start && j.scheduled_end)
    .map((j) => [new Date(j.scheduled_start as string), new Date(j.scheduled_end as string)] as const);

  for (const [start, end] of await calendarBusy(company.id, now, horizon, opts.excludeJobId)) {
    busy.push([new Date(start), new Date(end)]);
  }
  const slots: Slot[] = [];
  const earliest = addMinutes(now, 60); // at least an hour's notice

  for (let d = opts.firstDay ?? 0; d <= days && d < calendar.days.length && slots.length < max; d++) {
    const localDay = calendar.days[d];
    const hours = company.business_hours[DAY_KEYS[localDay.index]];
    if (!hours) continue;

    const dateStr = localDay.key;
    const open = fromZonedTime(`${dateStr}T${hours[0]}:00`, tz);
    const close = fromZonedTime(`${dateStr}T${hours[1]}:00`, tz);

    const requested = opts.fromTime ? fromZonedTime(`${dateStr}T${opts.fromTime}:00`, tz) : null;
    const noon = fromZonedTime(`${dateStr}T12:00:00`, tz);
    for (let start = open; addMinutes(start, durationMinutes) <= close && slots.length < max; start = addMinutes(start, step)) {
      const end = addMinutes(start, durationMinutes);
      if (opts.period === "morning" && start >= noon) break;
      if (opts.period === "afternoon" && start < noon) continue;
      if (opts.excludeJobId && jobs?.some(j => j.id === opts.excludeJobId && new Date(j.scheduled_start).getTime() === +start)) continue;
      if (start < earliest || (requested && start < requested)) continue;
      if (opts.after && +start <= Date.parse(opts.after)) continue;
      if (opts.before && +start >= Date.parse(opts.before)) continue;
      if (busy.some(([bs, be]) => start < be && end > bs)) continue;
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

/** Recheck voice offers before saving, including newly busy times. */
export async function voiceSlotAvailable(company: CompanyHours, iso: string, duration: number, excludeJobId?: string, now = new Date()) {
  const start = new Date(iso);
  if (!Number.isFinite(+start) || start.toISOString() !== iso) return false;
  const date = formatInTimeZone(start, company.timezone, "yyyy-MM-dd");
  const day = shopCalendar(company.timezone, now).days.findIndex(d => d.key === date);
  if (day < 0) return false;
  const slots = await findOpenSlots(company, duration, {
    now, firstDay: day, days: day, excludeJobId,
    fromTime: formatInTimeZone(start, company.timezone, "HH:mm"),
  });
  return slots.some(slot => slot.start === iso);
}

/** True if no scheduled/dispatched job overlaps [start, start + duration). */
export async function isSlotFree(companyId: string, startIso: string, durationMinutes: number, excludeJobId?: string): Promise<boolean> {
  const start = new Date(startIso);
  const end = addMinutes(start, durationMinutes);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return false;
  let query = supabaseAdmin()
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .in("status", ["scheduled", "dispatched"])
    .lt("scheduled_start", end.toISOString())
    .gt("scheduled_end", start.toISOString());
  if (excludeJobId) query = query.neq("id", excludeJobId);
  const {count,error} = await query;
  if (error) throw error;
  if (count !== 0 || start <= new Date()) return false;
  return !(await calendarBusy(companyId, start, end, excludeJobId)).some(([a,b]) => +start < b && +end > a);
}

export function formatLocal(iso: string, tz: string): string {
  return formatInTimeZone(new Date(iso), tz, "EEE MMM d, h:mm a");
}
