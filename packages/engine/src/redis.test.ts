import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { runRedisCheck, sendRedisCommands } from "./redis";

/** A real Redis: the one from Docker Compose (`--profile test`), or wherever `TEST_REDIS_URL` says. */
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";

describe("the Redis check", () => {
  // A user that exists only for this file, so signing in can be tried on any Redis.
  const user = `vigia-test-${process.pid}`;
  const password = "a-password-for-this-test";
  let silent: Server;
  let silentPort: number;
  let chattyPort: number;
  let chatty: Server;
  let closedPort: number;
  const accepted: Socket[] = [];

  const admin = (command: string[]) => sendRedisCommands(new URL(REDIS_URL), [command], 5000);

  beforeAll(async () => {
    const created = await admin(["ACL", "SETUSER", user, "on", `>${password}`, "+ping"]);
    if (!created.ok || created.replies[0] !== "+OK") {
      throw new Error(
        `No Redis to test against at ${REDIS_URL}. Start one with: docker compose --profile test up -d redis`,
      );
    }

    const listen = async (onConnection: (socket: Socket) => void) => {
      const server = createServer((socket) => {
        accepted.push(socket);
        socket.on("error", () => undefined);
        onConnection(socket);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return server;
    };
    // Something that accepts the connection and never says a word.
    silent = await listen(() => undefined);
    silentPort = (silent.address() as AddressInfo).port;
    // Something that answers, but is not Redis.
    chatty = await listen((socket) => socket.write("HTTP/1.1 400 Bad Request\r\n\r\n"));
    chattyPort = (chatty.address() as AddressInfo).port;

    // A port nothing listens on: grab one, then free it.
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    closedPort = (spare.address() as AddressInfo).port;
    await new Promise((resolve) => spare.close(resolve));
  });

  afterAll(async () => {
    await admin(["ACL", "DELUSER", user]);
    for (const socket of accepted) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
    await new Promise((resolve) => chatty.close(resolve));
  });

  /** The test Redis's connection string, with something changed. */
  const connection = (change: (url: URL) => void = () => undefined) => {
    const url = new URL(REDIS_URL);
    change(url);
    return url.toString();
  };
  const check = (url: string, timeoutMs = 5000) => runRedisCheck({ type: "redis", url, timeoutMs });

  it("is up when Redis answers PONG, and measures how long it took", async () => {
    const outcome = await check(connection());

    expect(outcome).toMatchObject({ status: "up", message: "PONG" });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("is the check the engine runs for a Redis monitor", async () => {
    const outcome = await runCheck({ type: "redis", url: connection(), timeoutMs: 5000 });

    expect(outcome.status).toBe("up");
  });

  it("signs in with the user and password of the connection string", async () => {
    const outcome = await check(
      connection((url) => {
        url.username = user;
        url.password = password;
      }),
    );

    expect(outcome).toMatchObject({ status: "up", message: "PONG" });
  });

  it("is down when the password is wrong, and says so without repeating it", async () => {
    const outcome = await check(
      connection((url) => {
        url.username = user;
        url.password = "not-the-password";
      }),
    );

    expect(outcome.status).toBe("down");
    expect(outcome.message).toMatch(/^Redis refused: WRONGPASS/);
    expect(outcome.message).not.toContain("not-the-password");
  });

  it("is down when nothing listens there", async () => {
    const outcome = await check(`redis://127.0.0.1:${closedPort}`);

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Could not connect (ECONNREFUSED)",
    });
  });

  it("is down when the server does not answer within the timeout", async () => {
    const startedAt = performance.now();

    const outcome = await check(`redis://127.0.0.1:${silentPort}`, 300);

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Connected, but no answer within 0.3 s",
    });
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  it("gives up on an answer that never ends, long before the timeout", async () => {
    // Something that keeps talking without ever finishing a line.
    const endless = createServer((socket) => {
      accepted.push(socket);
      socket.on("error", () => undefined);
      const timer = setInterval(() => socket.write("x".repeat(8 * 1024)), 1);
      socket.on("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => endless.listen(0, "127.0.0.1", resolve));
    const startedAt = performance.now();

    const outcome = await check(`redis://127.0.0.1:${(endless.address() as AddressInfo).port}`);
    await new Promise((resolve) => endless.close(resolve));

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Connected, but the connection was lost (the answer was too long)",
    });
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  it("repeats only the start of a long refusal", async () => {
    const wordy = createServer((socket) => {
      accepted.push(socket);
      socket.on("error", () => undefined);
      socket.write(`-ERR ${"no ".repeat(2000)}\r\n`);
      // It listens, so it notices when the other side hangs up.
      socket.resume();
    });
    await new Promise<void>((resolve) => wordy.listen(0, "127.0.0.1", resolve));

    const outcome = await check(`redis://127.0.0.1:${(wordy.address() as AddressInfo).port}`);
    await new Promise((resolve) => wordy.close(resolve));

    expect(outcome.status).toBe("down");
    expect(outcome.message).toMatch(/^Redis refused: ERR no no /);
    expect(outcome.message.length).toBeLessThan(250);
  });

  it("is down when what answers is not Redis", async () => {
    const outcome = await check(`redis://127.0.0.1:${chattyPort}`);

    expect(outcome).toMatchObject({
      status: "down",
      message: "Expected PONG, got HTTP/1.1 400 Bad Request",
    });
  });
});
