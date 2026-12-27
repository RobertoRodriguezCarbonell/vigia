import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { readPostgresConnection, runPostgresCheck } from "./postgres";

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
      // It listens, so it notices when the other side hangs up.
      socket.resume();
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
    // The connection is closed, not left open on a server that says nothing.
    const abandoned = accepted.at(-1) as Socket;
    if (!abandoned.destroyed) await new Promise((resolve) => abandoned.once("close", resolve));
    expect(abandoned.destroyed).toBe(true);
  });

  describe("reading the connection string", () => {
    it("takes who connects and where, decoded", () => {
      expect(
        readPostgresConnection("postgres://shop%40eu:p%40ss%2Fword@db.example.com:6543/shop%20db"),
      ).toEqual({
        host: "db.example.com",
        port: 6543,
        user: "shop@eu",
        password: "p@ss/word",
        database: "shop db",
        ssl: false,
      });
    });

    it("leaves out what is not there, so the driver's defaults apply", () => {
      expect(readPostgresConnection("postgresql://[::1]")).toEqual({
        host: "::1",
        port: 5432,
        user: undefined,
        password: undefined,
        database: undefined,
        ssl: false,
      });
    });

    const sslOf = (options: string) =>
      readPostgresConnection(`postgres://db.example.com/shop${options}`).ssl;

    it("connects in the clear only when nothing asks for TLS, or sslmode says to", () => {
      expect(sslOf("")).toBe(false);
      expect(sslOf("?sslmode=disable")).toBe(false);
      expect(sslOf("?ssl=false")).toBe(false);
      expect(sslOf("?application_name=shop")).toBe(false);
    });

    it("uses TLS, checking the certificate, whenever something asks for it", () => {
      const asking = [
        "?sslmode=allow",
        "?sslmode=prefer",
        "?sslmode=require",
        "?sslmode=verify-ca",
        "?sslmode=verify-full",
        "?ssl=true",
        "?ssl=1",
        "?sslnegotiation=direct",
        "?sslrootcert=/etc/ssl/ca.pem",
        "?sslcert=/etc/ssl/client.pem&sslkey=/etc/ssl/client.key",
      ];
      for (const options of asking) expect(sslOf(options), options).toBe(true);
    });

    it("skips the certificate check only when told to", () => {
      expect(sslOf("?sslmode=no-verify")).toEqual({ rejectUnauthorized: false });
    });

    it("refuses what it does not understand, so nothing is sent in the clear by mistake", () => {
      for (const options of ["?sslmode=Require", "?sslmode=", "?sslmode=tls", "?ssl=yes"]) {
        expect(() => sslOf(options), options).toThrow(/^Unknown ssl/);
      }
    });

    it("lets sslmode=disable win over what else is there, as it says so outright", () => {
      expect(sslOf("?sslmode=disable&sslrootcert=/etc/ssl/ca.pem")).toBe(false);
    });

    it("does not follow options that would make it read files of this machine", () => {
      const config = readPostgresConnection(
        "postgres://db.example.com/shop?sslmode=require&sslcert=/etc/passwd&sslkey=/etc/shadow&sslrootcert=/etc/hosts&host=/var/run/postgresql",
      );

      expect(config).toEqual({
        host: "db.example.com",
        port: 5432,
        user: undefined,
        password: undefined,
        database: "shop",
        ssl: true,
      });
    });

    it("checks a database whose connection string carries such options without reading the files", async () => {
      const outcome = await check(
        connection((url) => {
          url.searchParams.set("sslmode", "disable");
          url.searchParams.set("sslcert", "/no/such/file");
          url.searchParams.set("sslrootcert", "/no/such/file");
        }),
      );

      expect(outcome.status).toBe("up");
    });
  });
});
