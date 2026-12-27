/** How much of what the other side answered is repeated in an error. */
const MAX_QUOTED_LENGTH = 200;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is being looked for.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]+/g;

/**
 * Posts JSON and hands back the answer, whatever its status. Throws, saying
 * why, when no answer comes. Redirects are not followed: a redirected POST
 * usually arrives as a GET with no body, which would look delivered without
 * being so.
 */
export async function postJson(url: string, body: unknown, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Vigia" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(`No answer within ${timeoutMs} ms`);
    }
    throw new Error(describeFailure(error));
  }
}

/** fetch hides the reason ("fetch failed") one level down. */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  if (cause instanceof Error && cause.message) return cause.message;
  return error.message;
}

/** The start of what the other side answered, as one line that is safe to keep and show. */
export async function readStart(response: Response): Promise<string> {
  try {
    const text = (await response.text()).replace(CONTROL_CHARACTERS, " ").trim();
    return text.length > MAX_QUOTED_LENGTH ? `${text.slice(0, MAX_QUOTED_LENGTH)}…` : text;
  } catch {
    return "";
  }
}

/** Throws unless the answer is in the 200s, with the status and what the other side said about it. */
export async function expectAccepted(
  response: Response,
  reasonIn: (body: string) => string = (body) => body,
): Promise<void> {
  if (response.ok) {
    // Nothing in the body is needed; let the connection go.
    await response.body?.cancel();
    return;
  }
  const reason = reasonIn(await readStart(response));
  throw new Error(reason ? `HTTP ${response.status}: ${reason}` : `HTTP ${response.status}`);
}

/** The field of a JSON answer that says what went wrong, or nothing when there is none. */
export function jsonField(body: string, field: string): string {
  try {
    const value = (JSON.parse(body) as Record<string, unknown> | null)?.[field];
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}
