import { runTickNow } from "@/lib/tick";
import { checkTickAccess } from "@/lib/tick-access";

// One tick may take a while: failed checks are retried before a monitor counts as down.
export const maxDuration = 300;

/**
 * Runs one tick of the engine. For installations without a worker, or to check
 * more often than the schedule does: anything that can make an HTTP request on
 * a timer can call it, with the secret as a bearer token. Calls may overlap
 * with each other and with the worker; no check runs twice.
 */
async function tick(request: Request): Promise<Response> {
  const access = checkTickAccess(request, process.env.VIGIA_TICK_SECRET);
  if (access === "off") {
    return Response.json(
      { error: "The tick endpoint is off. Set VIGIA_TICK_SECRET to turn it on." },
      { status: 503 },
    );
  }
  if (access === "refused") {
    return Response.json({ error: "Wrong or missing tick secret." }, { status: 401 });
  }

  try {
    const summary = await runTickNow("external");
    if (!summary) {
      return Response.json({ error: "DATABASE_URL is not set." }, { status: 503 });
    }
    return Response.json(summary);
  } catch (error) {
    console.error("Tick failed:", error);
    return Response.json({ error: "The tick failed. See the server log." }, { status: 500 });
  }
}

export { tick as GET, tick as POST };
