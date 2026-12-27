import type { schema } from "@vigia/db";
import type { CheckOutcome, CheckRequest, CheckRunner } from "./check";

const DAY_MS = 24 * 60 * 60 * 1000;

/** When an answer that arrived is still not good enough. */
export type Thresholds = {
  /** A slower answer than this is degraded. Null when no answer is too slow. */
  slowThresholdMs: number | null;
  /** A certificate expiring within this many days is degraded. */
  certExpiryDays: number;
};

/** What a check concluded once the monitor's thresholds were applied. */
export type CheckVerdict = {
  status: schema.CheckStatus;
  latencyMs: number | null;
  message: string;
};

/**
 * Runs one check. A check that throws is a failed check, not a failure of
 * whoever asked for it, and so is a request that cannot even be put together.
 */
export async function runSafely(
  runCheck: CheckRunner,
  request: () => CheckRequest,
): Promise<CheckOutcome> {
  try {
    return await runCheck(request());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "down", latencyMs: null, message };
  }
}

const MAX_MESSAGE_LENGTH = 500;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is being looked for.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * A message as it can be stored and shown. Part of it is whatever the other
 * side said (a DNS record, a refusal), which can hold anything: a null byte
 * cannot be stored at all, and other control characters do not belong on a
 * screen or in a notification.
 */
export function printable(message: string): string {
  const clean = message.replace(CONTROL_CHARACTERS, "\ufffd");
  return clean.length > MAX_MESSAGE_LENGTH ? `${clean.slice(0, MAX_MESSAGE_LENGTH)}…` : clean;
}

/** Applies the monitor's thresholds: a service that answers slowly, or whose certificate is about to expire, is degraded. */
export function judge(thresholds: Thresholds, outcome: CheckOutcome, now: Date): CheckVerdict {
  const { status, latencyMs } = outcome;
  const message = printable(outcome.message);
  if (status === "down") return { status, latencyMs, message };

  const warnings: string[] = [];
  if (
    thresholds.slowThresholdMs !== null &&
    latencyMs !== null &&
    latencyMs > thresholds.slowThresholdMs
  ) {
    warnings.push(`slower than ${thresholds.slowThresholdMs} ms`);
  }
  if (outcome.certificateExpiresAt) {
    const msLeft = outcome.certificateExpiresAt.getTime() - now.getTime();
    if (msLeft <= thresholds.certExpiryDays * DAY_MS) {
      const daysLeft = Math.floor(msLeft / DAY_MS);
      const when = daysLeft < 1 ? "less than a day" : daysLeft === 1 ? "1 day" : `${daysLeft} days`;
      warnings.push(`the certificate expires in ${when}`);
    }
  }
  if (warnings.length === 0) return { status: "up", latencyMs, message };
  return { status: "degraded", latencyMs, message: `${message}, but ${warnings.join(" and ")}` };
}
