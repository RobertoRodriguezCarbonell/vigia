import { handleSchedule } from "@vercel/schedules";
import { runTickNow } from "@/lib/tick";

// One tick may take a while: failed checks are retried before a monitor counts as down.
export const maxDuration = 300;

const runScheduledTick = handleSchedule(async () => {
  // A tick that throws shows as a failed run in the schedule's history.
  const summary = await runTickNow("schedule");
  if (!summary) throw new Error("DATABASE_URL is not set.");
});

/**
 * The tick that Vercel Schedules runs (see vercel.json). On Vercel this
 * function has no public address: only the scheduler can call it, so it needs
 * no secret. Anywhere else nothing vouches for the caller, so it does not exist.
 */
export async function POST(request: Request): Promise<Response> {
  if (!process.env.VERCEL) return new Response(null, { status: 404 });
  return runScheduledTick(request);
}
