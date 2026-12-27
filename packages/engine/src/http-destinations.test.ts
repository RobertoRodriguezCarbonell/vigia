import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runHttpCheck } from "./http";

/** What the fake resolver answers for each name. Public ones are from the ranges kept for examples. */
const NAMES: Record<string, string[]> = {
  "public.test": ["203.0.113.10"],
  "other-public.test": ["198.51.100.7"],
  "intranet.test": ["10.0.0.5"],
  "other-intranet.test": ["192.168.1.20"],
  "local.test": ["127.0.0.1"],
  "metadata.test": ["169.254.169.254"],
  "link-local-v6.test": ["fe80::1"],
  "mixed.test": ["203.0.113.10", "10.0.0.5"],
  "sneaky.test": ["203.0.113.10", "169.254.169.254"],
};

describe("where an HTTP check may go", () => {
  let server: Server;
  let port: number;
  /** Every request the server got, as "host path". */
  const reached: string[] = [];
  /** Every name the resolver was asked for. */
  const resolved: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://server");
      reached.push(`${request.headers.host?.split(":")[0]} ${url.pathname}`);
      const hops = /^\/hops\/(\d+)$/.exec(url.pathname);
      if (url.pathname === "/to") {
        response.writeHead(302, { location: url.searchParams.get("url") ?? "" }).end();
      } else if (hops && Number(hops[1]) > 0) {
        response.writeHead(307, { location: `/hops/${Number(hops[1]) - 1}` }).end();
      } else if (url.pathname === "/nowhere") {
        response.writeHead(302).end();
      } else {
        response.end("ok");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  beforeEach(() => {
    reached.length = 0;
    resolved.length = 0;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  /** The address of the local server under another name: every address leads to it in these tests. */
  const at = (host: string, path = "/ok") => `http://${host}:${port}${path}`;
  const redirectingTo = (host: string, target: string) =>
    at(host, `/to?url=${encodeURIComponent(target)}`);

  const resolve = async (hostname: string) => {
    resolved.push(hostname);
    const addresses = NAMES[hostname];
    if (!addresses) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    return addresses;
  };
  /** A check by a monitor of the internet, unless it is said to be one of a private network. */
  const check = (url: string, allowPrivate = false) =>
    runHttpCheck(
      {
        type: "http",
        url,
        timeoutMs: 5000,
        acceptedStatusCodes: "200-299",
        expectedText: null,
        allowPrivate,
        basicAuth: null,
      },
      // Wherever the check decided to go, the connection lands on the local server.
      { resolve, route: () => "127.0.0.1" },
    );
  const inPrivateNetwork = true;
  const refusal = (message: string) => ({ status: "down", latencyMs: null, message });
  const notSet = "this monitor is not set to check a private network";

  describe("for a monitor of the internet", () => {
    it("reaches a public address", async () => {
      expect(await check(at("public.test"))).toMatchObject({ status: "up", message: "HTTP 200" });
      expect(reached).toEqual(["public.test /ok"]);
    });

    it("follows a redirect to another public address", async () => {
      const outcome = await check(redirectingTo("public.test", at("other-public.test")));

      expect(outcome).toMatchObject({ status: "up", message: "HTTP 200" });
      expect(reached).toEqual(["public.test /to", "other-public.test /ok"]);
    });

    it("does not follow a redirect to a private address, and says why", async () => {
      const outcome = await check(redirectingTo("public.test", at("intranet.test", "/admin")));

      expect(outcome).toEqual(
        refusal(`Refused a redirect to a private address (intranet.test is 10.0.0.5): ${notSet}`),
      );
      expect(reached).toEqual(["public.test /to"]);
    });

    it("does not follow a redirect to this machine", async () => {
      const targets = [`http://127.0.0.1:${port}/ok`, `http://[::1]:${port}/ok`, at("local.test")];
      for (const target of targets) {
        const outcome = await check(redirectingTo("public.test", target));

        expect(outcome.status, target).toBe("down");
        expect(outcome.message, target).toMatch(/^Refused a redirect to a private address/);
      }
      expect(reached.filter((request) => request.endsWith("/ok"))).toEqual([]);
    });

    it("does not follow a redirect to a name that also has a private address", async () => {
      const outcome = await check(redirectingTo("public.test", at("mixed.test")));

      expect(outcome).toEqual(
        refusal(`Refused a redirect to a private address (mixed.test is 10.0.0.5): ${notSet}`),
      );
    });

    it("does not go to a private address its own name has come to stand for", async () => {
      // The site's name server now answers with an address inside: nobody chose that.
      expect(await check(at("intranet.test"))).toEqual(
        refusal(`Refused: intranet.test resolves to a private address (10.0.0.5), and ${notSet}`),
      );
      expect(await check(at("mixed.test"))).toEqual(
        refusal(`Refused: mixed.test resolves to a private address (10.0.0.5), and ${notSet}`),
      );
      expect(await check(at("local.test"))).toMatchObject({ status: "down", latencyMs: null });
      expect(await check(`http://10.0.0.5:${port}/ok`)).toEqual(
        refusal(`Refused: 10.0.0.5 is a private address, and ${notSet}`),
      );
      expect(reached).toEqual([]);
    });
  });

  describe("link-local and cloud metadata addresses", () => {
    it("are never checked, as an address or as what a name stands for", async () => {
      const refused = [
        [`http://169.254.169.254:${port}/latest/meta-data/`, "169.254.169.254"],
        [`http://[fe80::1]:${port}/`, "fe80::1"],
        [`http://[::ffff:169.254.169.254]:${port}/`, "::ffff:a9fe:a9fe"],
        [`http://[64:ff9b::a9fe:a9fe]:${port}/`, "64:ff9b::a9fe:a9fe"],
        [`http://100.100.100.200:${port}/`, "100.100.100.200"],
        [`http://168.63.129.16:${port}/`, "168.63.129.16"],
        [at("metadata.test"), "metadata.test is 169.254.169.254"],
        [at("link-local-v6.test"), "link-local-v6.test is fe80::1"],
        [at("sneaky.test"), "sneaky.test is 169.254.169.254"],
      ] as const;
      for (const [url, where] of refused) {
        for (const allowPrivate of [false, inPrivateNetwork]) {
          expect(await check(url, allowPrivate), url).toEqual(
            refusal(`Refused: a link-local or cloud metadata address is not checked (${where})`),
          );
        }
      }
      expect(reached).toEqual([]);
    });

    it("are never followed to, by a monitor of the internet or of a private network", async () => {
      for (const [from, allowPrivate] of [
        ["public.test", false],
        ["intranet.test", inPrivateNetwork],
      ] as const) {
        const literal = await check(
          redirectingTo(from, `http://169.254.169.254:${port}/latest/meta-data/`),
          allowPrivate,
        );
        const named = await check(redirectingTo(from, at("metadata.test")), allowPrivate);

        expect(literal, from).toEqual(
          refusal("Refused a redirect to a link-local or cloud metadata address (169.254.169.254)"),
        );
        expect(named, from).toEqual(
          refusal(
            "Refused a redirect to a link-local or cloud metadata address (metadata.test is 169.254.169.254)",
          ),
        );
      }
      expect(reached.every((request) => request.endsWith("/to"))).toBe(true);
    });
  });

  describe("for a monitor of a private network", () => {
    it("reaches a private address, by name or by address", async () => {
      expect(await check(at("intranet.test"), inPrivateNetwork)).toMatchObject({ status: "up" });
      expect(await check(at("local.test"), inPrivateNetwork)).toMatchObject({ status: "up" });
      expect(await check(`http://127.0.0.1:${port}/ok`, inPrivateNetwork)).toMatchObject({
        status: "up",
      });
      expect(await check(`http://10.0.0.5:${port}/ok`, inPrivateNetwork)).toMatchObject({
        status: "up",
      });
    });

    it("follows redirects within private addresses, and out to the internet and back", async () => {
      const within = await check(
        redirectingTo("intranet.test", at("other-intranet.test")),
        inPrivateNetwork,
      );
      const out = await check(redirectingTo("intranet.test", at("public.test")), inPrivateNetwork);
      const outAndBack = await check(
        redirectingTo("intranet.test", redirectingTo("public.test", at("intranet.test"))),
        inPrivateNetwork,
      );

      expect(within).toMatchObject({ status: "up", message: "HTTP 200" });
      expect(out).toMatchObject({ status: "up", message: "HTTP 200" });
      expect(outAndBack).toMatchObject({ status: "up", message: "HTTP 200" });
    });
  });

  describe("what a name stands for", () => {
    it("is asked once, and the answer that was judged is the one connected to", async () => {
      await check(at("public.test"));

      expect(resolved).toEqual(["public.test"]);
    });

    it("cannot change between being judged and being connected to", async () => {
      // A name server that says something harmless the first time and something else after.
      let asked = 0;
      const outcome = await runHttpCheck(
        {
          type: "http",
          url: at("rebind.test"),
          timeoutMs: 5000,
          acceptedStatusCodes: "200-299",
          expectedText: null,
          allowPrivate: false,
          basicAuth: null,
        },
        {
          resolve: async () => (asked++ === 0 ? ["203.0.113.10"] : ["10.0.0.5"]),
          route: (address) => {
            // Only what was judged may be connected to.
            if (address !== "203.0.113.10") throw new Error(`connected to ${address}`);
            return "127.0.0.1";
          },
        },
      );

      expect(outcome).toMatchObject({ status: "up" });
      expect(asked).toBe(1);
    });

    it("is asked again for each redirect", async () => {
      await check(redirectingTo("public.test", at("other-public.test")));

      expect(resolved).toEqual(["public.test", "other-public.test"]);
    });

    it("fails the check when it stands for nothing", async () => {
      expect(await check(at("gone.test"))).toEqual(refusal("Could not connect (ENOTFOUND)"));
    });

    it("fails the check when nobody answers what it stands for in time", async () => {
      const outcome = await runHttpCheck(
        {
          type: "http",
          url: at("slow.test"),
          timeoutMs: 200,
          acceptedStatusCodes: "200-299",
          expectedText: null,
          allowPrivate: false,
          basicAuth: null,
        },
        { resolve: () => new Promise(() => undefined) },
      );

      expect(outcome).toEqual(refusal("No response within 0.2 s"));
    });
  });

  describe("redirects", () => {
    it("are followed only to http and https addresses", async () => {
      for (const target of [
        "ftp://public.test/file",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "gopher://public.test/",
      ]) {
        expect(await check(redirectingTo("public.test", target)), target).toEqual(
          refusal("Refused a redirect to an address that is not http or https"),
        );
      }
    });

    it("are followed a few times, and no more", async () => {
      expect(await check(at("public.test", "/hops/5"))).toMatchObject({ status: "up" });
      expect(reached).toHaveLength(6);

      reached.length = 0;
      expect(await check(at("public.test", "/hops/6"))).toEqual(
        refusal("Too many redirects: gave up after 5"),
      );
      expect(reached).toHaveLength(6);
    });

    it("that say where relative to where they are stay on the same host", async () => {
      await check(at("public.test", "/hops/1"));

      expect(reached).toEqual(["public.test /hops/1", "public.test /hops/0"]);
    });

    it("that do not say where are the answer", async () => {
      expect(await check(at("public.test", "/nowhere"))).toMatchObject({
        status: "down",
        message: "HTTP 302",
      });
    });
  });
});
