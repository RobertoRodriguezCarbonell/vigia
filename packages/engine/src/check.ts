import { isIP } from "node:net";
import type { schema } from "@vigia/db";
import { runHttpCheck } from "./http";
import { runTcpCheck } from "./tcp";

export type HttpCheckRequest = {
  type: "http";
  url: string;
  timeoutMs: number;
  /** Codes and ranges separated by commas: "200-299, 404". */
  acceptedStatusCodes: string;
  /** Text the response must contain, or null when any body will do. */
  expectedText: string | null;
};

export type TcpCheckRequest = {
  type: "tcp";
  /** A host name or an IP address, without brackets. */
  host: string;
  port: number;
  timeoutMs: number;
};

/** Everything a check needs to run, with no database in sight. */
export type CheckRequest = HttpCheckRequest | TcpCheckRequest;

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
  }
};

type MonitorColumns = {
  type: schema.MonitorType;
  config: schema.MonitorConfig;
};

/** The request that checks a monitor as it is saved. */
export function checkRequestFor(
  monitor: MonitorColumns & { timeoutSeconds: number },
): CheckRequest {
  const timeoutMs = monitor.timeoutSeconds * 1000;
  // The two columns are written together, so the type says which settings these are.
  const target = { type: monitor.type, config: monitor.config } as schema.MonitorTarget;
  switch (target.type) {
    case "http":
      return { type: "http", ...target.config, timeoutMs };
    case "tcp":
      return { type: "tcp", ...target.config, timeoutMs };
  }
}

/** Host and port as they are written together: an IPv6 address goes in brackets. */
export function hostAndPort(host: string, port: number): string {
  return `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
}

/** Where a monitor points, as one line: the URL, or `tcp://host:port`. */
export function addressOf(monitor: MonitorColumns): string {
  const target = { type: monitor.type, config: monitor.config } as schema.MonitorTarget;
  switch (target.type) {
    case "http":
      return target.config.url;
    case "tcp":
      return `tcp://${hostAndPort(target.config.host, target.config.port)}`;
  }
}
