import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseStatusCodes, runHttpCheck } from "./http";

describe("the HTTP check", () => {
  let server: Server;
  let origin: string;
  let closedOrigin: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === "/ok") {
        response.end("Welcome to the shop");
      } else if (request.url === "/slow") {
        setTimeout(() => response.end("late"), 2000).unref();
      } else if (request.url === "/slow-body") {
        response.write("start");
        setTimeout(() => response.end("late"), 2000).unref();
      } else if (request.url === "/endless") {
        // A body that never ends, 64 KB at a time.
        const chunk = "x".repeat(64 * 1024);
        const timer = setInterval(() => response.write(chunk), 1);
        response.on("close", () => clearInterval(timer));
      } else if (request.url === "/moved") {
        response.writeHead(302, { location: "/ok" }).end();
      } else {
        response.writeHead(404).end("Not here");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // A port nothing listens on: grab one, then free it.
    const spare = createServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    closedOrigin = `http://127.0.0.1:${(spare.address() as AddressInfo).port}`;
    await new Promise((resolve) => spare.close(resolve));
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const check = (path: string, overrides: Record<string, unknown> = {}) =>
    runHttpCheck({
      type: "http",
      url: `${origin}${path}`,
      timeoutMs: 5000,
      acceptedStatusCodes: "200-299",
      expectedText: null,
      ...overrides,
    });

  it("is up when the response code is accepted, and measures how long it took", async () => {
    const outcome = await check("/ok");

    expect(outcome).toMatchObject({ status: "up", message: "HTTP 200" });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
    expect(outcome.latencyMs).toBeLessThan(5000);
  });

  it("is down when the response code is not accepted", async () => {
    expect(await check("/missing")).toMatchObject({ status: "down", message: "HTTP 404" });
  });

  it("is up for an unusual code the monitor explicitly accepts", async () => {
    expect(await check("/missing", { acceptedStatusCodes: "200-299, 404" })).toMatchObject({
      status: "up",
      message: "HTTP 404",
    });
  });

  it("follows redirects to the final response", async () => {
    expect(await check("/moved")).toMatchObject({ status: "up", message: "HTTP 200" });
  });

  it("is up when the expected text is in the response", async () => {
    expect(await check("/ok", { expectedText: "the shop" })).toMatchObject({ status: "up" });
  });

  it("is down when the expected text is missing from the response", async () => {
    expect(await check("/ok", { expectedText: "Add to cart" })).toMatchObject({
      status: "down",
      message: "HTTP 200, but the expected text was not found",
    });
  });

  it("stops reading a response that is too big to search, instead of filling memory", async () => {
    expect(await check("/endless", { expectedText: "needle", timeoutMs: 4000 })).toMatchObject({
      status: "down",
      message: "HTTP 200, but the expected text was not found",
    });
  });

  it("is down when the server does not answer within the timeout", async () => {
    expect(await check("/slow", { timeoutMs: 100 })).toEqual({
      status: "down",
      latencyMs: null,
      message: "No response within 0.1 s",
    });
  });

  it("applies the timeout to the response body too", async () => {
    expect(await check("/slow-body", { timeoutMs: 100, expectedText: "late" })).toMatchObject({
      status: "down",
      message: "No response within 0.1 s",
    });
  });

  it("is down when nothing is listening", async () => {
    const outcome = await runHttpCheck({
      type: "http",
      url: `${closedOrigin}/`,
      timeoutMs: 5000,
      acceptedStatusCodes: "200-299",
      expectedText: null,
    });

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Could not connect (ECONNREFUSED)",
    });
  });
});

describe("an HTTP check that cannot even be attempted", () => {
  it("says why when the failure has no error code", async () => {
    // Node refuses to connect to a handful of ports, such as 9, before touching the network.
    const outcome = await runHttpCheck({
      type: "http",
      url: "http://127.0.0.1:9/",
      timeoutMs: 5000,
      acceptedStatusCodes: "200-299",
      expectedText: null,
    });

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "Could not connect (bad port)",
    });
  });
});

describe("accepted status codes", () => {
  it("understands single codes and ranges separated by commas", () => {
    expect(parseStatusCodes("200-299")).toEqual([[200, 299]]);
    expect(parseStatusCodes(" 200, 301-302 ,404")).toEqual([
      [200, 200],
      [301, 302],
      [404, 404],
    ]);
  });

  it("rejects anything that is not a list of HTTP status codes", () => {
    for (const text of ["", "abc", "99", "600", "300-200", "200-", "200,,204", "2e2"]) {
      expect(parseStatusCodes(text), text).toBeNull();
    }
  });
});
