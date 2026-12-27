import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { connect as connectTls } from "node:tls";
import { type AddressKind, classifyAddress } from "./addresses";
import type { CheckOutcome, HttpCheckRequest } from "./check";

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

/** Finds the IP addresses a host name stands for. Tests swap in a fake. */
export type ResolveHost = (hostname: string) => Promise<string[]>;

export type HttpCheckOptions = {
  /** Who to ask what a name resolves to. Left out, whoever this machine asks. */
  resolve?: ResolveHost;
  /**
   * Where the connection to an address that passed really goes. Only tests
   * give one, to stand a local server in for addresses out on the internet.
   */
  route?: (address: string) => string;
};

/** How many redirects a check follows before it gives up. */
const MAX_REDIRECTS = 5;
const REDIRECT_CODES = [301, 302, 303, 307, 308];

const resolveWithSystem: ResolveHost = async (hostname) =>
  (await lookup(hostname, { all: true })).map((found) => found.address);

/** A check that was not made, on purpose. Its message is what the user is told. */
class Refusal extends Error {}

const describeKind = {
  private: "a private address",
  forbidden: "a link-local or cloud metadata address",
};

/**
 * Whether a URL says by itself that it is on this machine or on a private
 * network: `localhost`, or an address such as `10.0.0.5`. Whoever types one
 * of those means it. A name does not say: where it leads is up to whoever
 * runs its name server, today and tomorrow.
 */
export function pointsAtPrivateAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  return isIP(host) !== 0 && classifyAddress(host) === "private";
}

/**
 * One address of the way to the answer: the monitor's own, or one it was
 * redirected to. The addresses are the ones the connection will be made to,
 * so what is judged here is what is reached.
 */
type Hop = { url: URL; addresses: string[] };

/**
 * Works out where a hop leads and whether the check may go there. Link-local
 * and cloud metadata addresses are never reached. A private address is
 * reached only by a monitor that is meant to check a private network: a site
 * out on the internet cannot send the check inside, by a redirect or by
 * changing what its name stands for.
 */
async function vetHop(
  url: URL,
  rules: { allowPrivate: boolean; redirected: boolean },
  resolve: ResolveHost,
): Promise<Hop> {
  // URL keeps the brackets around an IPv6 address; neither the resolver nor the socket wants them.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host);
  if (addresses.length === 0) throw Object.assign(new Error("no address"), { code: "ENOTFOUND" });

  // A name can stand for several addresses, and any of them may be the one reached.
  const kinds = addresses.map(classifyAddress);
  const worst = (kind: AddressKind) => addresses[kinds.indexOf(kind)] as string;
  const where = (address: string) => (address === host ? address : `${host} is ${address}`);
  if (kinds.includes("forbidden")) {
    throw new Refusal(
      rules.redirected
        ? `Refused a redirect to ${describeKind.forbidden} (${where(worst("forbidden"))})`
        : `Refused: ${describeKind.forbidden} is not checked (${where(worst("forbidden"))})`,
    );
  }
  if (kinds.includes("private") && !rules.allowPrivate) {
    const reason = "this monitor is not set to check a private network";
    throw new Refusal(
      rules.redirected
        ? `Refused a redirect to ${describeKind.private} (${where(worst("private"))}): ${reason}`
        : worst("private") === host
          ? `Refused: ${host} is ${describeKind.private}, and ${reason}`
          : `Refused: ${host} resolves to ${describeKind.private} (${worst("private")}), and ${reason}`,
    );
  }
  return { url, addresses };
}

/** A resolver for the connection of one hop: it answers with the addresses that were judged, and no others. */
function lookupFor(hop: Hop, route: (address: string) => string): LookupFunction {
  return (_hostname, options, callback) => {
    const found = hop.addresses.map((address) => {
      const routed = route(address);
      return { address: routed, family: isIP(routed) };
    });
    if (options.all) callback(null, found);
    else callback(null, (found[0] as (typeof found)[number]).address, found[0]?.family);
  };
}

/** Asks one hop for its answer: the response as it starts, with its body still to come. */
function ask(
  hop: Hop,
  route: (address: string) => string,
  signal: AbortSignal,
  /** What to sign in with, when this hop is the one the login is for. */
  authorization?: string,
): Promise<IncomingMessage> {
  const host = hop.url.hostname.replace(/^\[|\]$/g, "");
  const request = (hop.url.protocol === "https:" ? httpsRequest : httpRequest)({
    // An address is connected to as it is, with nothing to look up.
    host: isIP(host) ? route(host) : host,
    port: hop.url.port || undefined,
    path: `${hop.url.pathname}${hop.url.search}`,
    method: "GET",
    headers: {
      host: hop.url.host,
      "user-agent": "Vigia uptime monitor",
      accept: "*/*",
      ...(authorization && { authorization }),
    },
    // A connection of its own: none is kept from a check to the next.
    agent: false,
    lookup: lookupFor(hop, route),
    signal,
  });
  return new Promise((resolve, reject) => {
    request.once("response", resolve);
    request.once("error", reject);
    request.end();
  });
}

/**
 * Up when the address answers with an accepted status code, and with the
 * expected text if there is one. Redirects are followed one at a time, a few
 * at most, and only to where this monitor's checks may go: see `vetHop`.
 */
export async function runHttpCheck(
  request: HttpCheckRequest,
  options: HttpCheckOptions = {},
): Promise<CheckOutcome> {
  const accepted =
    parseStatusCodes(request.acceptedStatusCodes) ??
    (parseStatusCodes(DEFAULT_ACCEPTED_STATUS_CODES) as CodeRange[]);
  const resolve = options.resolve ?? resolveWithSystem;
  const route = options.route ?? ((address) => address);
  const startedAt = performance.now();
  // One deadline for the whole check: every redirect, the body and the certificate.
  const deadline = AbortSignal.timeout(request.timeoutMs);
  let response: IncomingMessage | undefined;

  try {
    const { allowPrivate } = request;
    const lookUp = withDeadline(resolve, deadline);
    let hop = await vetHop(new URL(request.url), { allowPrivate, redirected: false }, lookUp);
    const first = hop;
    const authorization =
      request.basicAuth &&
      `Basic ${Buffer.from(`${request.basicAuth.username}:${request.basicAuth.password}`).toString("base64")}`;
    for (let redirects = 0; ; redirects++) {
      // The login is for the site the monitor points at. Wherever that site
      // sends the check next, it does not get the password.
      const forThisSite = hop.url.origin === first.url.origin ? authorization : null;
      response = await ask(hop, route, deadline, forThisSite ?? undefined);
      const location = response.headers.location;
      if (!REDIRECT_CODES.includes(response.statusCode ?? 0) || !location) break;
      response.destroy();
      if (redirects === MAX_REDIRECTS) {
        throw new Refusal(`Too many redirects: gave up after ${MAX_REDIRECTS}`);
      }
      const next = URL.canParse(location, hop.url) ? new URL(location, hop.url) : null;
      if (next?.protocol !== "http:" && next?.protocol !== "https:") {
        throw new Refusal("Refused a redirect to an address that is not http or https");
      }
      // Where the check may go is settled by the monitor, not by where each hop happens to be.
      hop = await vetHop(next, { allowPrivate, redirected: true }, lookUp);
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    const summary = `HTTP ${response.statusCode}`;
    const status = response.statusCode ?? 0;
    if (!accepted.some(([from, to]) => status >= from && status <= to)) {
      return { status: "down", latencyMs, message: summary };
    }
    if (
      request.expectedText !== null &&
      !(await readStart(response)).includes(request.expectedText)
    ) {
      return {
        status: "down",
        latencyMs,
        message: `${summary}, but the expected text was not found`,
      };
    }
    // The certificate gets what the request left, and is asked of the same addresses.
    const timeLeftMs = request.timeoutMs - (performance.now() - startedAt);
    const certificateExpiresAt = await readCertificateExpiry(first.url, timeLeftMs, {
      lookup: lookupFor(first, route),
      route,
    });
    return { status: "up", latencyMs, message: summary, certificateExpiresAt };
  } catch (error) {
    const message =
      error instanceof Refusal
        ? error.message
        : describeFailure(error, deadline.aborted, request.timeoutMs);
    return { status: "down", latencyMs: null, message };
  } finally {
    // Whatever of the body was not read is not wanted.
    response?.destroy();
  }
}

/** A resolver that gives up when the check's time does: a name server can hang too. */
function withDeadline(resolve: ResolveHost, deadline: AbortSignal): ResolveHost {
  return (hostname) =>
    new Promise((found, failed) => {
      const giveUp = () => failed(deadline.reason);
      if (deadline.aborted) return giveUp();
      deadline.addEventListener("abort", giveUp, { once: true });
      resolve(hostname)
        .then(found, failed)
        .finally(() => deadline.removeEventListener("abort", giveUp));
    });
}

/** How much of a response is searched for the expected text. */
const MAX_BODY_BYTES = 1024 * 1024;

/** Reads the start of the body and drops the rest, so a huge response cannot fill memory. */
async function readStart(response: IncomingMessage): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    text += decoder.decode(chunk, { stream: true });
    bytes += chunk.byteLength;
    // Leaving the loop closes the stream.
    if (bytes >= MAX_BODY_BYTES) break;
  }
  return text + decoder.decode();
}

function describeFailure(error: unknown, timedOut: boolean, timeoutMs: number): string {
  if (timedOut) return `No response within ${timeoutMs / 1000} s`;
  // Trying several addresses of one name fails with all their errors together.
  const first = error instanceof AggregateError ? error.errors[0] : error;
  const { code, message } = (first ?? {}) as { code?: unknown; message?: unknown };
  const reason = [code, message].find((detail) => typeof detail === "string" && detail !== "");
  return reason ? `Could not connect (${reason})` : "Could not connect";
}

/**
 * Asks the site for its TLS certificate and returns when it expires, or null
 * when there is none to read. Whether the certificate is trusted is not judged
 * here: the request itself already fails on one that is not.
 */
export function readCertificateExpiry(
  url: URL,
  timeoutMs: number,
  /** How the check that asks got to the site, so the certificate is read from the same place. */
  via: { lookup?: LookupFunction; route?: (address: string) => string } = {},
): Promise<Date | null> {
  if (url.protocol !== "https:" || timeoutMs <= 0) return Promise.resolve(null);
  // URL keeps the brackets around an IPv6 address; the socket does not want them.
  const host = url.hostname.replace(/^\[|\]$/g, "");

  return new Promise((resolve) => {
    const socket = connectTls({
      host: isIP(host) && via.route ? via.route(host) : host,
      lookup: via.lookup,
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
