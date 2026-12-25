import { createServer as createPlainServer } from "node:http";
import { createServer, type Server } from "node:https";
import { type AddressInfo, createServer as createTcpServer } from "node:net";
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

  it("gives up at the deadline even when the site keeps trickling data", async () => {
    // Announces a long TLS record, then sends it one byte at a time: the
    // connection is never idle, and the handshake never finishes.
    const trickler = createTcpServer((socket) => {
      socket.on("error", () => {});
      socket.write(Buffer.from([0x16, 0x03, 0x03, 0x40, 0x00]));
      const timer = setInterval(() => socket.write(Buffer.from([0])), 20);
      socket.on("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => trickler.listen(0, "127.0.0.1", resolve));
    const tricklerPort = (trickler.address() as AddressInfo).port;

    try {
      const startedAt = performance.now();
      const expiry = await readCertificateExpiry(
        new URL(`https://127.0.0.1:${tricklerPort}/`),
        300,
      );

      expect(expiry).toBeNull();
      expect(performance.now() - startedAt).toBeLessThan(1500);
    } finally {
      await new Promise((resolve) => trickler.close(resolve));
    }
  }, 4000);
});
