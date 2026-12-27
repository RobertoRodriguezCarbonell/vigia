import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDnsName, readExpectedValue, runDnsCheck } from "./dns";
import { startTestDnsServer, type TestDnsServer } from "./testing-dns";

const LONG_TEXT = `v=DKIM1; k=rsa; p=${"A".repeat(400)}`;

describe("the DNS check", () => {
  let server: TestDnsServer;

  beforeAll(async () => {
    server = await startTestDnsServer(
      {
        "shop.test": {
          A: ["192.0.2.10", "192.0.2.11"],
          AAAA: ["20010db8000000000000000000000001"],
          MX: ["10 mail.shop.test", "20 backup.shop.test"],
          TXT: ["v=spf1 include:_spf.shop.test ~all", LONG_TEXT],
          NS: ["ns1.shop.test", "ns2.shop.test"],
        },
        "www.shop.test": { CNAME: ["shop.test"] },
        "odd.test": { TXT: ["bell\u0007 and null\u0000 inside"] },
        "busy.test": {
          A: ["192.0.2.1", "192.0.2.2", "192.0.2.3", "192.0.2.4", "192.0.2.5", "192.0.2.6"],
        },
      },
      ["silent.test"],
    );
  });

  afterAll(async () => {
    await server.close();
  });

  const check = (
    hostname: string,
    recordType: "A" | "AAAA" | "CNAME" | "MX" | "TXT" | "NS",
    expectedValue: string,
    timeoutMs = 5000,
  ) =>
    runDnsCheck({ type: "dns", hostname, recordType, expectedValue, timeoutMs }, [server.address]);

  it("is up when the record has the expected value, and measures how long it took", async () => {
    const outcome = await check("shop.test", "A", "192.0.2.10");

    expect(outcome).toMatchObject({ status: "up", message: "A record is 192.0.2.10" });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("is up when any of the name's records of that type has it", async () => {
    expect(await check("shop.test", "A", "192.0.2.11")).toMatchObject({ status: "up" });
    expect(await check("shop.test", "NS", "ns2.shop.test")).toMatchObject({ status: "up" });
  });

  it("compares each type of record the way it is written", async () => {
    const outcomes = await Promise.all([
      check("shop.test", "AAAA", "2001:db8::1"),
      check("www.shop.test", "CNAME", "shop.test"),
      check("shop.test", "MX", "10 mail.shop.test"),
      check("shop.test", "MX", "backup.shop.test"),
      check("shop.test", "TXT", "v=spf1 include:_spf.shop.test ~all"),
      check("shop.test", "TXT", LONG_TEXT),
    ]);

    expect(outcomes.map((outcome) => outcome.status)).toEqual(Array(6).fill("up"));
  });

  it("is down when the record has another value, and says which", async () => {
    const outcome = await check("shop.test", "A", "192.0.2.99");

    expect(outcome).toMatchObject({
      status: "down",
      message: "A record is 192.0.2.10, 192.0.2.11, not 192.0.2.99",
    });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("is down when the priority of an MX record is not the expected one", async () => {
    const outcome = await check("shop.test", "MX", "5 mail.shop.test");

    expect(outcome).toMatchObject({
      status: "down",
      message: "MX record is 10 mail.shop.test, 20 backup.shop.test, not 5 mail.shop.test",
    });
  });

  it("repeats only some of what it found when there is a lot", async () => {
    const many = await check("busy.test", "A", "192.0.2.99");
    const long = await check("shop.test", "TXT", "v=spf1 -all");

    expect(many.message).toBe(
      "A record is 192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5 and others, not 192.0.2.99",
    );
    expect(long.message.length).toBeLessThan(250);
  });

  it("compares a text as it is, whatever it holds", async () => {
    const outcome = await check("odd.test", "TXT", "bell\u0007 and null\u0000 inside");

    expect(outcome.status).toBe("up");
  });

  it("is down when the name does not exist", async () => {
    const outcome = await check("gone.test", "A", "192.0.2.10");

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "gone.test does not exist",
    });
  });

  it("is down when the name has no record of that type", async () => {
    const outcome = await check("www.shop.test", "MX", "mail.shop.test");

    expect(outcome).toEqual({
      status: "down",
      latencyMs: null,
      message: "www.shop.test has no MX record",
    });
  });

  it("is down when no answer comes within the timeout", async () => {
    const startedAt = performance.now();

    const outcome = await check("silent.test", "A", "192.0.2.10", 300);

    expect(outcome).toEqual({ status: "down", latencyMs: null, message: "No answer within 0.3 s" });
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  it("is down when there is nobody to ask", async () => {
    const gone = await startTestDnsServer({});
    await gone.close();

    const outcome = await runDnsCheck(
      {
        type: "dns",
        hostname: "shop.test",
        recordType: "A",
        expectedValue: "192.0.2.10",
        timeoutMs: 300,
      },
      [gone.address],
    );

    expect(outcome.status).toBe("down");
    expect(outcome.latencyMs).toBeNull();
  });
});

describe("reading what a DNS monitor is given", () => {
  it("writes a name one way", () => {
    expect(readDnsName(" Shop.Example.COM. ")).toBe("shop.example.com");
    expect(readDnsName("_dmarc.example.com")).toBe("_dmarc.example.com");
    expect(readDnsName("münchen.example")).toBe("xn--mnchen-3ya.example");
  });

  it("refuses what is not a name", () => {
    const refused = [
      "",
      "192.0.2.1",
      "::1",
      "https://example.com",
      "example.com/path",
      "two words",
      "a..b",
      "-a.example",
      `${"a".repeat(64)}.example`,
    ];
    for (const text of refused) expect(readDnsName(text), text).toBeNull();
  });

  it("writes an expected value the way answers are written", () => {
    expect(readExpectedValue("A", " 192.0.2.1 ")).toBe("192.0.2.1");
    expect(readExpectedValue("AAAA", "2001:0DB8:0000:0000:0000:0000:0000:0001")).toBe(
      "2001:db8::1",
    );
    expect(readExpectedValue("CNAME", "Shop.Example.com.")).toBe("shop.example.com");
    expect(readExpectedValue("NS", "NS1.example.com")).toBe("ns1.example.com");
    expect(readExpectedValue("MX", "010  Mail.Example.com.")).toBe("10 mail.example.com");
    expect(readExpectedValue("MX", "mail.example.com")).toBe("mail.example.com");
    expect(readExpectedValue("TXT", " v=spf1 -all ")).toBe("v=spf1 -all");
  });

  it("refuses a value a record of that type cannot have", () => {
    const refused = [
      ["A", "2001:db8::1"],
      ["A", "shop.example.com"],
      ["A", "192.0.2"],
      ["AAAA", "192.0.2.1"],
      ["CNAME", "192.0.2.1"],
      ["CNAME", "https://example.com"],
      ["MX", "ten mail.example.com"],
      ["MX", "10 192.0.2.1"],
      ["NS", ""],
      ["TXT", " "],
      ["TXT", "x".repeat(1001)],
    ] as const;
    for (const [type, text] of refused)
      expect(readExpectedValue(type, text), `${type} ${text}`).toBeNull();
  });
});
