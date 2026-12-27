import { recordHeartbeat } from "@vigia/engine";
import { getDb } from "@/lib/db";

/**
 * Takes a heartbeat: a scheduled job or a backup calls this when it finishes,
 * and its monitor is up from that moment. Nobody is signed in on the machine
 * that calls it, so the token in the address is all it takes; it says nothing
 * about the monitor to whoever does not have one.
 */
async function heartbeat(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  const db = getDb();
  if (!db) return Response.json({ error: "DATABASE_URL is not set." }, { status: 503 });

  try {
    const result = await recordHeartbeat(db, token);
    if (result === "unknown") {
      return Response.json({ error: "No heartbeat monitor has this address." }, { status: 404 });
    }
    // A paused monitor is not an error of the job's: it did its part.
    return Response.json({ ok: true, paused: result === "paused" });
  } catch (error) {
    // Not the error as it is: it repeats the query and what was asked for, the token with it.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null;
    console.error("Could not record the heartbeat:", cause?.message ?? "the database failed");
    return Response.json({ error: "The heartbeat could not be recorded." }, { status: 500 });
  }
}

// Whatever the job finds easiest to send. Never cached: every call is news.
export const dynamic = "force-dynamic";
export { heartbeat as GET, heartbeat as HEAD, heartbeat as POST };
