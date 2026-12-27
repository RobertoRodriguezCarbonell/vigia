import { Socket } from "node:net";
import pg from "pg";
import type { CheckOutcome, PostgresCheckRequest } from "./check";

/**
 * What a connection string says, read field by field. It is not handed to the
 * driver whole: the driver would also follow options such as `sslcert`, which
 * make it read files of the machine Vigía runs on. Of the options, only the
 * ones that say whether to use TLS are listened to. Throws when one of those
 * says something that is not understood: guessing could mean a password sent
 * in the clear.
 */
export function readPostgresConnection(connectionString: string): pg.ClientConfig {
  const url = new URL(connectionString);
  return {
    // URL keeps the brackets around an IPv6 address; the socket does not want them.
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port) || 5432,
    user: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined,
    database: decodeURIComponent(url.pathname.slice(1)) || undefined,
    ssl: sslFor(url.searchParams),
  };
}

/** The options that only make sense over TLS. Their files are not read, but they do ask for it. */
const TLS_ONLY_OPTIONS = ["sslcert", "sslkey", "sslrootcert"];

/**
 * Plain only when the connection string asks for nothing else, or says
 * `sslmode=disable`. Anything that asks for TLS gets it with the certificate
 * checked, `prefer` and `allow` included: falling back to a plain connection
 * is not something to do quietly. Only `no-verify` skips the check.
 */
function sslFor(options: URLSearchParams): pg.ClientConfig["ssl"] {
  const sslmode = options.get("sslmode");
  switch (sslmode) {
    case "disable":
      return false;
    case "allow":
    case "prefer":
    case "require":
    case "verify-ca":
    case "verify-full":
      return true;
    case "no-verify":
      return { rejectUnauthorized: false };
    case null:
      break;
    default:
      throw new Error(`Unknown sslmode in the connection string: ${sslmode.slice(0, 50)}`);
  }

  const ssl = options.get("ssl");
  if (ssl !== null && !["true", "1", "false", "0"].includes(ssl)) {
    throw new Error(`Unknown ssl option in the connection string: ${ssl.slice(0, 50)}`);
  }
  const wanted =
    ssl === "true" ||
    ssl === "1" ||
    options.get("sslnegotiation") === "direct" ||
    TLS_ONLY_OPTIONS.some((option) => options.has(option));
  return wanted;
}

/**
 * Up when the database lets us in and answers a trivial query before the
 * timeout: a server that accepts connections but cannot run a query is not
 * doing its job.
 */
export async function runPostgresCheck(request: PostgresCheckRequest): Promise<CheckOutcome> {
  const startedAt = performance.now();
  let connected = false;
  let deadline: NodeJS.Timeout | undefined;
  let client: pg.Client | undefined;
  // Ours, so it can be closed whatever the driver is in the middle of.
  const socket = new Socket();
  const attempt = (async (): Promise<CheckOutcome> => {
    client = new pg.Client({
      ...readPostgresConnection(request.url),
      application_name: "vigia",
      stream: () => socket,
    });
    // A broken connection reports itself here too; the attempt already has its answer.
    client.on("error", () => undefined);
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

  let outcome: CheckOutcome | undefined;
  try {
    outcome = await Promise.race([attempt, timedOut]);
    return outcome;
  } finally {
    clearTimeout(deadline);
    if (outcome?.status === "up") {
      // A goodbye, not waited for, and the socket closed for good if it is not answered.
      client?.end().catch(() => undefined);
      setTimeout(() => socket.destroy(), 1000).unref();
    } else {
      // No goodbye for a server that is not answering: it could hold the socket open.
      socket.destroy();
    }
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
