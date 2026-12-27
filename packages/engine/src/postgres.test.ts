import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { runPostgresCheck } from "./postgres";

describe("the Postgres check", () => {
  let testDb: TestDatabase;
  let silent: Server;
  let silentPort: number;
  let closedPort: number;
  const accepted: Socket[] = [];

  beforeAll(async () => {
    // A real database that exists only for this file.
    testDb = await createTestDatabase();

    // Something that accepts the connection and never says a word.
    silent = createServer((socket) => {
      accepted.push(socket);
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    silentPort = (silent.address() as AddressInfo).port;

    // A port nothing listens on: grab one, then free it.
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    closedPort = (spare.address() as AddressInfo).port;
    await new Promise((resolve) => spare.close(resolve));
  });

  afterAll(async () => {
    for (const socket of accepted) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
    await testDb.destroy();
  });

  /** The test database's connection string, with something changed. */
  const connection = (change: (url: URL) => void = () => undefined) => {
    const url = new URL(testDb.url);
    change(url);
    return url.toString();
  };
  const check = (url: string, timeoutMs = 5000) =>
    runPostgresCheck({ type: "postgres", url, timeoutMs });

  it("is up when the database lets it in and answers a query, and measures how long it took", async () => {
    const outcome = await check(connection());

    expect(outcome).toMatchObject({ status: "up", message: "Connected and answered a query" });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("is the check the engine runs for a Postgres monitor", async () => {
    const outcome = await runCheck({ type: "postgres", url: connection(), timeoutMs: 5000 });

    expect(outcome.status).toBe("up");
  });

  it("is down when the password is wrong, and says so without repeating it", async () => {
    const outcome = await check(
      connection((url) => {
        url.password = "not-the-password";
      }),
    );

    expect(outcome).toMatchObject({ status: "down", latencyMs: null });
    expect(outcome.message).toMatch(/^Could not connect \(password authentication failed/);
    expect(outcome.message).not.toContain("not-the-password");
  });

  it("is down when the database does not exist", async () => {
    const outcome = await check(
      connection((url) => {
        url.pathname = "/vigia_no_such_database";
      }),
    );

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: 'Could not connect (database "vigia_no_such_database" does not exist)',
    });
  });

  it("is down when nothing listens there", async () => {
    const outcome = await check(`postgres://vigia:vigia@127.0.0.1:${closedPort}/vigia`);

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Could not connect (ECONNREFUSED)",
    });
  });

  it("is down when the server does not answer within the timeout", async () => {
    const startedAt = performance.now();

    const outcome = await check(`postgres://vigia:vigia@127.0.0.1:${silentPort}/vigia`, 300);

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "No connection within 0.3 s",
    });
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });
});
