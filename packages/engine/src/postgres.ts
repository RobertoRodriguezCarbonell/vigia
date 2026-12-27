import pg from "pg";
import type { CheckOutcome, PostgresCheckRequest } from "./check";

/**
 * Up when the database lets us in and answers a trivial query before the
 * timeout: a server that accepts connections but cannot run a query is not
 * doing its job.
 */
export async function runPostgresCheck(request: PostgresCheckRequest): Promise<CheckOutcome> {
  const startedAt = performance.now();
  const client = new pg.Client({
    connectionString: request.url,
    application_name: "vigia",
  });
  // A broken connection reports itself here too; the attempt already has its answer.
  client.on("error", () => undefined);

  let connected = false;
  let deadline: NodeJS.Timeout | undefined;
  const attempt = (async (): Promise<CheckOutcome> => {
    await client.connect();
    connected = true;
    await client.query("select 1");
    return {
      status: "up",
      latencyMs: Math.round(performance.now() - startedAt),
      message: "Connected and answered a query",
    };
  })().catch(
    (error: unknown): CheckOutcome => ({
      status: "down",
      latencyMs: null,
      message: connected
        ? `Connected, but the query failed (${reasonOf(error)})`
        : `Could not connect (${reasonOf(error)})`,
    }),
  );
  // One deadline for connecting and asking, whatever each of them is doing.
  const timedOut = new Promise<CheckOutcome>((resolve) => {
    deadline = setTimeout(
      () =>
        resolve({
          status: "down",
          latencyMs: null,
          message: connected
            ? `Connected, but no answer within ${request.timeoutMs / 1000} s`
            : `No connection within ${request.timeoutMs / 1000} s`,
        }),
      request.timeoutMs,
    );
  });

  try {
    return await Promise.race([attempt, timedOut]);
  } finally {
    clearTimeout(deadline);
    // Not waited for: a server that stopped answering would hold the check open.
    client.end().catch(() => undefined);
  }
}

/** Why it failed, in the server's words when it said something, or the network's code. */
function reasonOf(error: unknown): string {
  const { code, message, severity } = (error ?? {}) as Record<string, unknown>;
  // The server's own refusals (a wrong password, a missing database) come with a severity.
  if (typeof severity === "string" && typeof message === "string" && message) return message;
  if (typeof code === "string" && code) return code;
  return typeof message === "string" && message ? message : "unknown error";
}
