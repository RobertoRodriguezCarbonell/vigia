import { connect as connectTcp, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import type { CheckOutcome, RedisCheckRequest } from "./check";

const DEFAULT_PORT = 6379;
/** The replies wanted are a few bytes each. Whatever sends more than this is not answering them. */
const MAX_REPLY_BYTES = 16 * 1024;
/** How much of what the other side said is repeated in a message. */
const MAX_QUOTED_LENGTH = 200;

/**
 * Up when Redis answers PONG to a PING before the timeout, after signing in
 * if the connection string has a password. Speaks the protocol directly: two
 * commands do not need a client library.
 */
export async function runRedisCheck(request: RedisCheckRequest): Promise<CheckOutcome> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);

  const commands: string[][] = [];
  if (password) commands.push(username ? ["AUTH", username, password] : ["AUTH", password]);
  commands.push(["PING"]);

  const result = await sendRedisCommands(url, commands, request.timeoutMs);
  if (!result.ok) {
    const message =
      result.failure === "timeout"
        ? result.connected
          ? `Connected, but no answer within ${request.timeoutMs / 1000} s`
          : `No connection within ${request.timeoutMs / 1000} s`
        : result.connected
          ? `Connected, but the connection was lost${result.reason ? ` (${result.reason})` : ""}`
          : `Could not connect${result.reason ? ` (${result.reason})` : ""}`;
    return { status: "down", latencyMs: null, message };
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  const refused = result.replies.find((reply) => reply.startsWith("-"));
  if (refused) {
    return {
      status: "down",
      latencyMs,
      message: `Redis refused: ${refused.slice(1, 1 + MAX_QUOTED_LENGTH)}`,
    };
  }
  const answer = result.replies.at(-1) ?? "";
  if (answer !== "+PONG") {
    return {
      status: "down",
      latencyMs,
      message: `Expected PONG, got ${answer.slice(0, MAX_QUOTED_LENGTH) || "nothing"}`,
    };
  }
  return { status: "up", latencyMs, message: "PONG" };
}

export type RedisExchange =
  | { ok: true; replies: string[] }
  | {
      ok: false;
      failure: "timeout" | "network";
      /** Whether the connection opened before it failed. */
      connected: boolean;
      /** The network's code for what went wrong, when it gave one. */
      reason?: string;
    };

/**
 * Sends commands whose replies are one line each, and returns those lines
 * with their type mark ("+OK", "-ERR …", ":1"). `rediss:` connects over TLS.
 */
export function sendRedisCommands(
  url: URL,
  commands: string[][],
  timeoutMs: number,
): Promise<RedisExchange> {
  // URL keeps the brackets around an IPv6 address; the socket does not want them.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port) || DEFAULT_PORT;
  const secure = url.protocol === "rediss:";

  return new Promise((resolve) => {
    const socket: Socket = secure
      ? // An IP address is not a valid server name to ask for.
        connectTls({ host, port, servername: isIP(host) ? undefined : host })
      : connectTcp({ host, port });
    let connected = false;
    let received = "";
    let receivedBytes = 0;

    const finish = (exchange: RedisExchange) => {
      clearTimeout(deadline);
      socket.destroy();
      resolve(exchange);
    };
    const deadline = setTimeout(
      () => finish({ ok: false, failure: "timeout", connected }),
      timeoutMs,
    );

    socket.once(secure ? "secureConnect" : "connect", () => {
      connected = true;
      socket.write(commands.map(encodeCommand).join(""));
    });
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("utf8");
      receivedBytes += chunk.byteLength;
      const lines = received.split("\r\n");
      // The last piece is whatever comes after the last complete line.
      if (lines.length > commands.length) {
        finish({ ok: true, replies: lines.slice(0, commands.length) });
      } else if (receivedBytes > MAX_REPLY_BYTES) {
        // Not left to fill memory until the timeout.
        finish({ ok: false, failure: "network", connected, reason: "the answer was too long" });
      }
    });
    socket.once("error", (error: NodeJS.ErrnoException) =>
      finish({ ok: false, failure: "network", connected, reason: error.code }),
    );
    socket.once("close", () => finish({ ok: false, failure: "network", connected }));
  });
}

/** A command as Redis reads it: an array of strings, each with its length in bytes. */
function encodeCommand(parts: string[]): string {
  const encoded = parts.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`);
  return `*${parts.length}\r\n${encoded.join("")}`;
}
