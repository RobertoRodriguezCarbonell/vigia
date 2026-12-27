import { connect, type Socket } from "node:net";
import type { CheckOutcome, TcpCheckRequest } from "./check";

/** Starts a connection. Tests swap in one that never gets anywhere. */
export type OpenSocket = (target: { host: string; port: number }) => Socket;

/**
 * Up when the port accepts a connection before the timeout. Nothing is sent
 * and nothing is read: the connection is closed as soon as it opens.
 */
export function runTcpCheck(
  request: TcpCheckRequest,
  openSocket: OpenSocket = connect,
): Promise<CheckOutcome> {
  const startedAt = performance.now();

  return new Promise((resolve) => {
    const socket = openSocket({ host: request.host, port: request.port });
    const finish = (outcome: CheckOutcome) => {
      clearTimeout(deadline);
      socket.destroy();
      resolve(outcome);
    };
    // A deadline for the whole attempt, name lookup included.
    const deadline = setTimeout(
      () =>
        finish({
          status: "down",
          latencyMs: null,
          message: `No connection within ${request.timeoutMs / 1000} s`,
        }),
      request.timeoutMs,
    );
    socket.once("connect", () =>
      finish({
        status: "up",
        latencyMs: Math.round(performance.now() - startedAt),
        message: `Port ${request.port} accepted the connection`,
      }),
    );
    socket.once("error", (error: NodeJS.ErrnoException) =>
      finish({
        status: "down",
        latencyMs: null,
        message: error.code ? `Could not connect (${error.code})` : "Could not connect",
      }),
    );
  });
}
