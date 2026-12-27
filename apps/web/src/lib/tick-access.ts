import { codesMatch, readCode } from "@vigia/auth";

/**
 * Whether a request may run a tick. `off` while VIGIA_TICK_SECRET is unset or
 * too short: nobody can run ticks from outside until the admin sets one.
 */
export type TickAccess = "allowed" | "refused" | "off";

const BEARER = /^Bearer +(.+)$/i;

/** The secret travels as `Authorization: Bearer …`, never in the address, where it would end up in logs. */
export function checkTickAccess(
  request: Request,
  configuredSecret: string | undefined,
): TickAccess {
  const secret = readCode(configuredSecret);
  if (!secret) return "off";
  const given = request.headers.get("authorization")?.match(BEARER)?.[1];
  return given && codesMatch(given, secret) ? "allowed" : "refused";
}
