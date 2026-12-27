import { describe, expect, it } from "vitest";
import { classifyAddress } from "./addresses";

describe("what kind of place an address is", () => {
  it("knows the internet", () => {
    const addresses = [
      "93.184.216.34",
      "8.8.8.8",
      "172.32.0.1",
      "2606:4700::1111",
      "2a00:1450::200e",
    ];
    for (const address of addresses) expect(classifyAddress(address), address).toBe("public");
  });

  it("knows this machine and private networks", () => {
    const addresses = [
      "127.0.0.1",
      "127.8.9.10",
      "0.0.0.0",
      "10.0.0.7",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.20",
      "100.64.0.1",
      "::1",
      "::",
      "fd12:3456:789a::1",
      "fc00::1",
    ];
    for (const address of addresses) expect(classifyAddress(address), address).toBe("private");
  });

  it("takes an IPv6 address as public only when it is known to be on the internet", () => {
    const addresses = [
      "2001:db8::1", // kept for examples
      "2001::1", // Teredo
      "100::1", // discard
      "4000::1", // not handed out
      "ff02::1", // multicast
      "fec0::1", // site-local
    ];
    for (const address of addresses) expect(classifyAddress(address), address).toBe("private");
  });

  it("knows where a check has no business: link-local and the metadata addresses of cloud providers", () => {
    const addresses = [
      "169.254.169.254",
      "169.254.0.1",
      "fe80::1",
      "fe80::1%eth0",
      "febf::1",
      "100.100.100.200",
      "192.0.0.192",
      "168.63.129.16",
      "fd00:ec2::254",
      "fd00:ec2::23",
      "fd20:ce::254",
    ];
    for (const address of addresses) expect(classifyAddress(address), address).toBe("forbidden");
  });

  it("sees through an IPv4 address written as an IPv6 one, however it is written", () => {
    const hiding = (ipv4: string, kind: string) => {
      const [a, b, c, d] = ipv4.split(".").map(Number) as [number, number, number, number];
      const high = ((a << 8) | b).toString(16);
      const low = ((c << 8) | d).toString(16);
      const spellings = [
        `::ffff:${ipv4}`, // mapped, with dots
        `::ffff:${high}:${low}`, // mapped
        `::ffff:0:${high}:${low}`, // mapped, the other way
        `::${high}:${low}`, // compatible
        `64:ff9b::${high}:${low}`, // translated
        `64:ff9b:1::${high}:${low}`, // translated, locally
        `2002:${high}:${low}::1`, // 6to4
      ];
      for (const address of spellings) expect(classifyAddress(address), address).toBe(kind);
    };
    hiding("169.254.169.254", "forbidden");
    hiding("168.63.129.16", "forbidden");
    hiding("10.0.0.7", "private");
    hiding("127.0.0.1", "private");
    hiding("93.184.216.34", "public");
  });

  it("takes what is not an address at all as forbidden", () => {
    for (const text of ["", "example.com", "169.254.169.254.example.com", "0x7f.1", "2130706433"]) {
      expect(classifyAddress(text), text).toBe("forbidden");
    }
  });
});
