import { isIP } from "node:net";
import { connect as connectTls } from "node:tls";

/** Everything a check needs to run, with no database in sight. */
export type CheckRequest = {
  type: "http";
  url: string;
  timeoutMs: number;
  /** Codes and ranges separated by commas: "200-299, 404". */
  acceptedStatusCodes: string;
  /** Text the response must contain, or null when any body will do. */
  expectedText: string | null;
};

export type CheckOutcome = {
  status: "up" | "down";
  /** Time until the response arrived, or null when none did. */
  latencyMs: number | null;
  message: string;
  /** When the site's TLS certificate expires, if it has one and it could be read. */
  certificateExpiresAt?: Date | null;
};

/** Runs a check against the network. Tests swap in a fake. */
export type CheckRunner = (request: CheckRequest) => Promise<CheckOutcome>;

export const DEFAULT_ACCEPTED_STATUS_CODES = "200-299";

type CodeRange = [from: number, to: number];

/** Reads "200-299, 404" into ranges, or returns null when it is not a list of HTTP status codes. */
export function parseStatusCodes(text: string): CodeRange[] | null {
  const ranges: CodeRange[] = [];
  for (const part of text.split(",")) {
    const match = /^(\d{3})(?:-(\d{3}))?$/.exec(part.trim());
    if (!match) return null;
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    if (from < 100 || to > 599 || from > to) return null;
    ranges.push([from, to]);
  }
  return ranges;
}

export const runHttpCheck: CheckRunner = async (request) => {
  const accepted =
    parseStatusCodes(request.acceptedStatusCodes) ??
    (parseStatusCodes(DEFAULT_ACCEPTED_STATUS_CODES) as CodeRange[]);
  const startedAt = performance.now();

  try {
    const response = await fetch(request.url, {
      signal: AbortSignal.timeout(request.timeoutMs),
      redirect: "follow",
      cache: "no-store",
      headers: { "user-agent": "Vigia uptime monitor" },
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    const summary = `HTTP ${response.status}`;

    if (!accepted.some(([from, to]) => response.status >= from && response.status <= to)) {
      await response.body?.cancel();
      return { status: "down", latencyMs, message: summary };
    }
    if (request.expectedText === null) {
      await response.body?.cancel();
    } else if (!(await readStart(response)).includes(request.expectedText)) {
      return {
        status: "down",
        latencyMs,
        message: `${summary}, but the expected text was not found`,
      };
    }
    // The whole check shares one deadline: the certificate gets what the request left.
    const timeLeftMs = request.timeoutMs - (performance.now() - startedAt);
    const certificateExpiresAt = await readCertificateExpiry(new URL(request.url), timeLeftMs);
    return { status: "up", latencyMs, message: summary, certificateExpiresAt };
  } catch (error) {
    return { status: "down", latencyMs: null, message: describeFailure(error, request.timeoutMs) };
  }
};

/** How much of a response is searched for the expected text. */
const MAX_BODY_BYTES = 1024 * 1024;

/** Reads the start of the body and drops the rest, so a huge response cannot fill memory. */
async function readStart(response: Response): Promise<string> {
  if (!response.body) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for await (const chunk of response.body) {
    text += decoder.decode(chunk, { stream: true });
    bytes += chunk.byteLength;
    // Leaving the loop cancels the stream.
    if (bytes >= MAX_BODY_BYTES) break;
  }
  return text + decoder.decode();
}

function describeFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof Error && error.name === "TimeoutError") {
    return `No response within ${timeoutMs / 1000} s`;
  }
  // fetch hides the network error (ECONNREFUSED, ENOTFOUND, an expired certificate…) in `cause`.
  const cause = error instanceof Error ? error.cause : undefined;
  const { code, message } = (cause ?? {}) as { code?: unknown; message?: unknown };
  const reason = [code, message].find((detail) => typeof detail === "string" && detail !== "");
  return reason ? `Could not connect (${reason})` : "Could not connect";
}

/**
 * Asks the site for its TLS certificate and returns when it expires, or null
 * when there is none to read. Whether the certificate is trusted is not judged
 * here: the request itself already fails on one that is not.
 */
export function readCertificateExpiry(url: URL, timeoutMs: number): Promise<Date | null> {
  if (url.protocol !== "https:" || timeoutMs <= 0) return Promise.resolve(null);
  // URL keeps the brackets around an IPv6 address; the socket does not want them.
  const host = url.hostname.replace(/^\[|\]$/g, "");

  return new Promise((resolve) => {
    const socket = connectTls({
      host,
      port: Number(url.port) || 443,
      // An IP address is not a valid server name to ask for.
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: false,
    });
    const finish = (expiry: Date | null) => {
      clearTimeout(deadline);
      socket.destroy();
      resolve(expiry);
    };
    // A deadline, not an idle timer: a site that keeps trickling data must not hold the check open.
    const deadline = setTimeout(() => finish(null), timeoutMs);
    socket.once("error", () => finish(null));
    socket.once("secureConnect", () => {
      const expiry = new Date(socket.getPeerCertificate().valid_to);
      finish(Number.isNaN(expiry.getTime()) ? null : expiry);
    });
  });
}
