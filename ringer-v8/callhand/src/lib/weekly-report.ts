import { fromZonedTime } from "date-fns-tz";
import { shopCalendar } from "@/lib/voice/calendar";

/** Previous complete local Monday-Sunday, including DST transitions. */
export function reportWeek(timezone: string, now: Date) {
  const today = new Date(shopCalendar(timezone, now).days[0].key + "T00:00:00Z");
  today.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7));
  const endKey = today.toISOString().slice(0, 10);
  today.setUTCDate(today.getUTCDate() - 7);
  const periodStart = today.toISOString().slice(0, 10);
  return {
    periodStart,
    from: fromZonedTime(periodStart + "T00:00:00", timezone).toISOString(),
    to: fromZonedTime(endKey + "T00:00:00", timezone).toISOString(),
  };
}

