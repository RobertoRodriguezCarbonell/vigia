import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { runTcpCheck } from "./tcp";

describe("the TCP check", () => {
  let server: Server;
  let port: number;
  let closedPort: number;
  const accepted: Socket[] = [];

  beforeAll(async () => {
    // A listener that speaks no protocol at all: it accepts and says nothing.
    server = createServer((socket) => {
      accepted.push(socket);
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;

    // A port nothing listens on: grab one, then free it.
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    closedPort = (spare.address() as AddressInfo).port;
    await new Promise((resolve) => spare.close(resolve));
  });

  afterAll(async () => {
    for (const socket of accepted) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  it("is up when the port accepts the connection, and measures how long it took", async () => {
    const outcome = await runTcpCheck({ type: "tcp", host: "127.0.0.1", port, timeoutMs: 5000 });

    expect(outcome).toMatchObject({
      status: "up",
      message: `Port ${port} accepted the connection`,
    });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reaches the listener by name as well as by address", async () => {
    const outcome = await runTcpCheck({ type: "tcp", host: "localhost", port, timeoutMs: 5000 });

    expect(outcome.status).toBe("up");
  });

  it("is the check the engine runs for a TCP monitor", async () => {
    const outcome = await runCheck({ type: "tcp", host: "127.0.0.1", port, timeoutMs: 5000 });

    expect(outcome.status).toBe("up");
  });

  it("is down when nothing listens on the port", async () => {
    const outcome = await runTcpCheck({
      type: "tcp",
      host: "127.0.0.1",
      port: closedPort,
      timeoutMs: 5000,
    });

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Could not connect (ECONNREFUSED)",
    });
  });

  it("is down when the host does not exist", async () => {
    const outcome = await runTcpCheck({
      type: "tcp",
      host: "no-such-host.invalid",
      port,
      timeoutMs: 5000,
    });

    expect(outcome.status).toBe("down");
    expect(outcome.message).toMatch(/^Could not connect \(E/);
  });

  it("is down when the connection is not accepted within the timeout", async () => {
    // The kernel answers for a local listener at once, so the wait is made
    // here: a connection to it that never gets past looking the name up.
    let stuck: Socket | undefined;
    const startedAt = performance.now();

    const outcome = await runTcpCheck(
      { type: "tcp", host: "listener.test", port, timeoutMs: 200 },
      (target) => {
        stuck = connect({ ...target, lookup: () => undefined });
        return stuck;
      },
    );

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "No connection within 0.2 s",
    });
    expect(performance.now() - startedAt).toBeLessThan(2000);
    // The attempt is abandoned, not left running.
    expect(stuck?.destroyed).toBe(true);
  });
});
