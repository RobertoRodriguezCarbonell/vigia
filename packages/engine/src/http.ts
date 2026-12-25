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
      return { status: "up", latencyMs, message: summary };
    }
    const body = await readStart(response);
    return body.includes(request.expectedText)
      ? { status: "up", latencyMs, message: summary }
      : { status: "down", latencyMs, message: `${summary}, but the expected text was not found` };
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
