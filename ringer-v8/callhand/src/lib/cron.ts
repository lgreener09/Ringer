/** Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Reject anything else. */
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

/** Only the production scheduler can initiate provider messaging. */
export function cronProductionMessagingAllowed(): boolean {
  return process.env.VERCEL_ENV === "production" && process.env.RINGER_DEPLOYMENT_ENV !== "sandbox";
}
