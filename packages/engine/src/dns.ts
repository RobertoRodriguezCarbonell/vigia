import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import type { schema } from "@vigia/db";
import type { CheckOutcome, DnsCheckRequest } from "./check";

export const DNS_RECORD_TYPES = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "TXT",
  "NS",
] as const satisfies schema.DnsRecordType[];

const MAX_NAME_LENGTH = 253;
const MAX_TXT_LENGTH = 1000;
/** How many of the values found are repeated in a message, and how much of each. */
const MAX_QUOTED_VALUES = 5;
const MAX_QUOTED_LENGTH = 100;

const LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);

/**
 * Reads a DNS name and writes it one way: lower case, no dot at the end.
 * Null when it is not one, an IP address included.
 */
export function readDnsName(text: string): string | null {
  const typed = text.trim().replace(/\.$/, "");
  if (typed === "" || isIP(typed) || /[\s/?#@\\:[\]]/.test(typed)) return null;
  if (!URL.canParse(`http://${typed}/`)) return null;
  // The URL parser lowers the case and writes names in other alphabets the way DNS has them.
  const name = new URL(`http://${typed}/`).hostname;
  return name.length <= MAX_NAME_LENGTH && NAME.test(name) && !isIP(name) ? name : null;
}

/** An IPv6 address written the one short way, so two spellings of the same address compare equal. */
const shortIpv6 = (address: string) => new URL(`http://[${address}]/`).hostname.slice(1, -1);

/**
 * Reads the value a record is expected to have and writes it the way answers
 * are written, so the two can be compared. Null when a record of that type
 * cannot have that value.
 */
export function readExpectedValue(recordType: schema.DnsRecordType, text: string): string | null {
  const typed = text.trim();
  switch (recordType) {
    case "A":
      return isIP(typed) === 4 ? typed : null;
    case "AAAA":
      return isIP(typed) === 6 ? shortIpv6(typed) : null;
    case "CNAME":
    case "NS":
      return readDnsName(typed);
    case "MX": {
      // With or without its priority in front: "10 mail.example.com".
      const match = /^(?:(\d{1,5})\s+)?(\S+)$/.exec(typed);
      const exchange = match && readDnsName(match[2] as string);
      if (!match || !exchange) return null;
      return match[1] === undefined ? exchange : `${Number(match[1])} ${exchange}`;
    }
    case "TXT":
      return typed !== "" && typed.length <= MAX_TXT_LENGTH ? typed : null;
  }
}

/** What one record of an answer holds, written as `readExpectedValue` writes it. */
function writtenValue(recordType: schema.DnsRecordType, record: unknown): string {
  switch (recordType) {
    case "A":
      return String(record);
    case "AAAA":
      return shortIpv6(String(record));
    case "CNAME":
    case "NS":
      return String(record).toLowerCase().replace(/\.$/, "");
    case "MX": {
      const { priority, exchange } = record as { priority: number; exchange: string };
      return `${priority} ${exchange.toLowerCase().replace(/\.$/, "")}`;
    }
    case "TXT":
      // A long text comes in pieces that are one text.
      return (record as string[]).join("");
  }
}

const matches = (recordType: schema.DnsRecordType, value: string, expected: string) =>
  value === expected ||
  // An MX record expected without its priority matches whatever priority it has.
  (recordType === "MX" && value.slice(value.indexOf(" ") + 1) === expected);

/**
 * Up when the name has a record of that type with the expected value. A name
 * can have several records of one type: one of them having it is enough.
 * `servers` says whom to ask; left out, it is whoever this machine asks.
 */
export async function runDnsCheck(
  request: DnsCheckRequest,
  servers?: string[],
): Promise<CheckOutcome> {
  const { hostname, recordType, expectedValue, timeoutMs } = request;
  const startedAt = performance.now();
  // One try: the monitor's own retries are what tries again.
  const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
  if (servers) resolver.setServers(servers);
  // The resolver's own timeout is per server asked; this one is for the whole check.
  const deadline = setTimeout(() => resolver.cancel(), timeoutMs);

  let records: unknown[];
  try {
    records = (await resolver.resolve(hostname, recordType)) as unknown[];
  } catch (error) {
    return { status: "down", latencyMs: null, message: describeFailure(error, request) };
  } finally {
    clearTimeout(deadline);
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  const values = records.map((record) => writtenValue(recordType, record));
  if (values.some((value) => matches(recordType, value, expectedValue))) {
    return { status: "up", latencyMs, message: `${recordType} record is ${quote(expectedValue)}` };
  }
  const found = values.slice(0, MAX_QUOTED_VALUES).map(quote).join(", ");
  const more = values.length > MAX_QUOTED_VALUES ? " and others" : "";
  return {
    status: "down",
    latencyMs,
    message: `${recordType} record is ${found}${more}, not ${quote(expectedValue)}`,
  };
}

const quote = (value: string) =>
  value.length > MAX_QUOTED_LENGTH ? `${value.slice(0, MAX_QUOTED_LENGTH)}…` : value;

function describeFailure(error: unknown, request: DnsCheckRequest): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  switch (code) {
    case "ETIMEOUT":
    case "ECANCELLED":
      return `No answer within ${request.timeoutMs / 1000} s`;
    case "ENOTFOUND":
      return `${request.hostname} does not exist`;
    case "ENODATA":
      return `${request.hostname} has no ${request.recordType} record`;
    default:
      return code ? `Could not resolve (${code})` : "Could not resolve";
  }
}
