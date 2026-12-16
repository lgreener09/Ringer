import { cronAuthorized } from "@/lib/cron";
import { drain } from "@/lib/google/sync";
export const maxDuration = 60;
export async function GET(req:Request) {
  if (!cronAuthorized(req)) return new Response(null,{status:401});
  await drain();
  return Response.json({ok:true});
}
