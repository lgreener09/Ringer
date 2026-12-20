import { checkAlertChannel } from "@/lib/notification-check";
import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { processNotificationOutbox } from "@/lib/notification-outbox";

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const totals = await processNotificationOutbox();
    await checkAlertChannel();
    return NextResponse.json(totals);
  }
  catch (error) { console.error("Notification retry cron failed"); return NextResponse.json({ error: "retry unavailable" }, { status: 503 }); }
}
