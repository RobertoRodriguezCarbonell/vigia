import { isIP } from "node:net";
import type { schema } from "@vigia/db";
import { open } from "@vigia/notify";
import { runDnsCheck } from "./dns";
import { pointsAtPrivateAddress, runHttpCheck } from "./http";
import { runPostgresCheck } from "./postgres";
import { runRedisCheck } from "./redis";
import { runTcpCheck } from "./tcp";

export type HttpCheckRequest = {
  type: "http";
  url: string;
  timeoutMs: number;
  /** Codes and ranges separated by commas: "200-299, 404". */
  acceptedStatusCodes: string;
  /** Text the response must contain, or null when any body will do. */
  expectedText: string | null;
  /** Whether the check may reach this machine or a private network: only when the monitor is meant to. */
  allowPrivate: boolean;
  /** The login to send as basic authentication, or null when the address asks for none. */
  basicAuth: { username: string; password: string } | null;
};

export type TcpCheckRequest = {
  type: "tcp";
  /** A host name or an IP address, without brackets. */
  host: string;
  port: number;
  timeoutMs: number;
};

export type PostgresCheckRequest = {
  type: "postgres";
  /** The connection string, password included: `postgres://user:password@host/database`. */
  url: string;
  timeoutMs: number;
};

export type RedisCheckRequest = {
  type: "redis";
  /** The connection string, password included. `rediss://` connects over TLS. */
  url: string;
  timeoutMs: number;
};

export type DnsCheckRequest = {
  type: "dns";
  hostname: string;
  recordType: schema.DnsRecordType;
  /** Written the way answers are written. One record of that type having it is enough. */
  expectedValue: string;
  timeoutMs: number;
};

/** Everything a check needs to run, with no database in sight. */
export type CheckRequest =
  HttpCheckRequest | TcpCheckRequest | PostgresCheckRequest | RedisCheckRequest | DnsCheckRequest;

export type CheckOutcome = {
  status: "up" | "down";
  /** Time until the answer arrived, or null when none did. */
  latencyMs: number | null;
  message: string;
  /** When the site's TLS certificate expires, if it has one and it could be read. */
  certificateExpiresAt?: Date | null;
};

/** Runs a check against the network. Tests swap in a fake. */
export type CheckRunner = (request: CheckRequest) => Promise<CheckOutcome>;

/** Runs a check with the runner of its type. */
export const runCheck: CheckRunner = (request) => {
  switch (request.type) {
    case "http":
      return runHttpCheck(request);
    case "tcp":
      return runTcpCheck(request);
    case "postgres":
      return runPostgresCheck(request);
    case "redis":
      return runRedisCheck(request);
    case "dns":
      return runDnsCheck(request);
  }
};

type MonitorColumns = {
  type: schema.MonitorType;
  config: schema.MonitorConfig;
};

/** The two columns are written together, so the type says which settings these are. */
export const targetOf = (monitor: MonitorColumns) =>
  ({ type: monitor.type, config: monitor.config }) as schema.MonitorTarget;

/** The connection string of a database monitor, or null when it cannot be read. */
export function openConnection(config: schema.SealedMonitorConfig): string | null {
  const opened = open(config.sealed);
  return typeof opened === "string" ? opened : null;
}

/**
 * The request that checks a monitor as it is saved. Throws when the monitor's
 * connection string cannot be read: there is nothing to check it with.
 */
export function checkRequestFor(
  monitor: MonitorColumns & { timeoutSeconds: number },
): CheckRequest {
  const timeoutMs = monitor.timeoutSeconds * 1000;
  const target = targetOf(monitor);
  switch (target.type) {
    case "http":
      return {
        type: "http",
        ...loginOf(target.config),
        acceptedStatusCodes: target.config.acceptedStatusCodes,
        expectedText: target.config.expectedText,
        // Said by its owner, or by the address as it is now: never by an address it used to have.
        allowPrivate:
          target.config.allowPrivate === true || pointsAtPrivateAddress(target.config.url),
        timeoutMs,
      };
    case "tcp":
      return { type: "tcp", ...target.config, timeoutMs };
    case "postgres":
    case "redis": {
      const url = openConnection(target.config);
      if (url === null) {
        throw new Error(
          "The connection string cannot be read: VIGIA_SECRET is missing or is not the one it was saved with",
        );
      }
      return { type: target.type, url, timeoutMs };
    }
    case "dns":
      return { type: "dns", ...target.config, timeoutMs };
    case "heartbeat":
      throw new Error("A heartbeat monitor has nothing to go and check: it waits to be called");
  }
}

/**
 * A web address with the login taken out of it, and that login. Null when
 * there was none. An address that cannot be read is handed back as it is.
 */
export function withoutLogin(address: string): {
  url: string;
  login: { username: string; password: string } | null;
} {
  if (!URL.canParse(address)) return { url: address, login: null };
  const url = new URL(address);
  if (url.username === "" && url.password === "") return { url: url.href, login: null };
  const login = {
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
  url.username = "";
  url.password = "";
  return { url: url.href, login };
}

/**
 * Where an HTTP monitor's check goes and what it signs in with. Throws when
 * the saved password cannot be read: checking without it would only tell that
 * the site asks for one.
 */
function loginOf(config: schema.HttpMonitorConfig): {
  url: string;
  basicAuth: { username: string; password: string } | null;
} {
  // A monitor saved before logins had a place of their own may still have one in its address.
  const { url, login } = withoutLogin(config.url);
  if (!config.basicAuth) return { url, basicAuth: login };
  const password = open(config.basicAuth.password);
  if (typeof password !== "string") {
    throw new Error(
      "The password cannot be read: VIGIA_SECRET is missing or is not the one it was saved with",
    );
  }
  return { url, basicAuth: { username: config.basicAuth.username, password } };
}

/** Host and port as they are written together: an IPv6 address goes in brackets. */
export function hostAndPort(host: string, port: number): string {
  return `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
}

/**
 * What a monitor is called when it is given no name: where it points. Null
 * for one that has no such name, or whose settings cannot be read.
 */
export function addressNameOf(monitor: MonitorColumns): string | null {
  const target = targetOf(monitor);
  switch (target.type) {
    case "http":
      return URL.canParse(target.config.url) ? new URL(target.config.url).host : null;
    case "tcp":
      return hostAndPort(target.config.host, target.config.port);
    case "postgres":
    case "redis": {
      const url = openConnection(target.config);
      return url !== null && URL.canParse(url) ? new URL(url).host : null;
    }
    case "dns":
      return target.config.hostname;
    case "heartbeat":
      return null;
  }
}

/**
 * A connection string as it can be shown: who connects and where, without the
 * password and without the options, which can hold secrets of their own.
 */
export function withoutSecrets(connection: URL): string {
  const user = connection.username ? `${connection.username}@` : "";
  const path = connection.pathname === "/" ? "" : connection.pathname;
  return `${connection.protocol}//${user}${connection.host}${path}`;
}

/**
 * Where a monitor points, as one line that is safe to show: the URL,
 * `tcp://host:port`, or a connection string without its password. Just the
 * scheme when the connection string cannot be read.
 */
export function addressOf(monitor: MonitorColumns): string {
  const target = targetOf(monitor);
  switch (target.type) {
    case "http":
      // Never with a login in it, whatever was saved before logins had a place of their own.
      return withoutLogin(target.config.url).url;
    case "tcp":
      return `tcp://${hostAndPort(target.config.host, target.config.port)}`;
    case "postgres":
    case "redis": {
      const url = openConnection(target.config);
      return url !== null && URL.canParse(url) ? withoutSecrets(new URL(url)) : `${target.type}://`;
    }
    case "dns":
      // The way a DNS question is written as an address (RFC 4501).
      return `dns:${target.config.hostname}?type=${target.config.recordType}`;
    case "heartbeat":
      // Its real address works as a password, and this line goes to the channels.
      return "heartbeat";
  }
}
