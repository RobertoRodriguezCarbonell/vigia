import { createServer as createPlainServer } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { generate } from "selfsigned";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readCertificateExpiry } from "./http";

describe("reading when a site's certificate expires", () => {
  // Certificates store whole seconds.
  const expiresAt = new Date("2031-03-04T05:06:07Z");
  let server: Server;
  let port: number;

  beforeAll(async () => {
    const keys = await generate([{ name: "commonName", value: "localhost" }], {
      notAfterDate: expiresAt,
    });
    server = createServer({ key: keys.private, cert: keys.cert }, (_request, response) => {
      response.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("reads the expiry date of the certificate the site presents", async () => {
    const expiry = await readCertificateExpiry(new URL(`https://localhost:${port}/health`), 5000);

    expect(expiry).toEqual(expiresAt);
  });

  it("has nothing to read on a plain http address", async () => {
    expect(await readCertificateExpiry(new URL(`http://localhost:${port}/`), 5000)).toBeNull();
  });

  it("gives up quietly when the site does not speak TLS", async () => {
    const plain = createPlainServer((_request, response) => response.end("ok"));
    await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
    const plainPort = (plain.address() as AddressInfo).port;

    try {
      expect(
        await readCertificateExpiry(new URL(`https://127.0.0.1:${plainPort}/`), 2000),
      ).toBeNull();
    } finally {
      plain.closeAllConnections();
      await new Promise((resolve) => plain.close(resolve));
    }
  });
});
