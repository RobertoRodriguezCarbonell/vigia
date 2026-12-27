import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runHttpCheck } from "./http";

describe("an HTTP check that signs in", () => {
  let server: Server;
  let port: number;
  /** What each request brought as its login, as "host path → header". */
  const seen: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://server");
      const host = request.headers.host?.split(":")[0];
      seen.push(`${host} ${url.pathname} → ${request.headers.authorization ?? "nothing"}`);
      if (url.pathname === "/to") {
        response.writeHead(302, { location: url.searchParams.get("url") ?? "" }).end();
      } else if (url.pathname === "/private") {
        const expected = `Basic ${Buffer.from("ana:s3cret wörd").toString("base64")}`;
        response.writeHead(request.headers.authorization === expected ? 200 : 401).end();
      } else {
        response.end("ok");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  beforeEach(() => {
    seen.length = 0;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const at = (host: string, path: string) => `http://${host}:${port}${path}`;
  const login = { username: "ana", password: "s3cret wörd" };
  const header = `Basic ${Buffer.from("ana:s3cret wörd").toString("base64")}`;
  const check = (url: string, basicAuth: typeof login | null = login) =>
    runHttpCheck(
      {
        type: "http",
        url,
        timeoutMs: 5000,
        acceptedStatusCodes: "200-299",
        expectedText: null,
        allowPrivate: true,
        basicAuth,
      },
      // Every name leads to the local server.
      { resolve: async () => ["127.0.0.1"] },
    );

  it("sends the login as basic authentication", async () => {
    expect(await check(at("shop.test", "/private"))).toMatchObject({
      status: "up",
      message: "HTTP 200",
    });
    expect(seen).toEqual([`shop.test /private → ${header}`]);
  });

  it("sends none when the monitor has none", async () => {
    expect(await check(at("shop.test", "/private"), null)).toMatchObject({
      status: "down",
      message: "HTTP 401",
    });
    expect(seen).toEqual(["shop.test /private → nothing"]);
  });

  it("is down when the site does not take the login", async () => {
    const outcome = await check(at("shop.test", "/private"), { username: "ana", password: "nope" });

    expect(outcome).toMatchObject({ status: "down", message: "HTTP 401" });
  });

  it("keeps sending it when the site redirects within itself", async () => {
    const outcome = await check(at("shop.test", `/to?url=${encodeURIComponent("/private")}`));

    expect(outcome).toMatchObject({ status: "up" });
    expect(seen).toEqual([`shop.test /to → ${header}`, `shop.test /private → ${header}`]);
  });

  it("does not hand it to another site the check is redirected to", async () => {
    const elsewhere = at("elsewhere.test", "/ok");

    const outcome = await check(at("shop.test", `/to?url=${encodeURIComponent(elsewhere)}`));

    expect(outcome).toMatchObject({ status: "up" });
    expect(seen).toEqual([`shop.test /to → ${header}`, "elsewhere.test /ok → nothing"]);
  });

  it("does not hand it to the same host on another port, or over another protocol", async () => {
    const other = createServer((request, response) => {
      seen.push(`other port → ${request.headers.authorization ?? "nothing"}`);
      response.end("ok");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherPort = (other.address() as AddressInfo).port;

    await check(
      at("shop.test", `/to?url=${encodeURIComponent(`http://shop.test:${otherPort}/ok`)}`),
    );
    await new Promise((resolve) => other.close(resolve));

    expect(seen).toEqual([`shop.test /to → ${header}`, "other port → nothing"]);
  });

  it("never repeats the password in what it says", async () => {
    const outcomes = [
      await check(at("shop.test", "/private"), { username: "ana", password: "nope-s3cret" }),
      await check(`http://shop.test:1/private`, { username: "ana", password: "nope-s3cret" }),
    ];

    expect(JSON.stringify(outcomes)).not.toContain("nope-s3cret");
  });
});
