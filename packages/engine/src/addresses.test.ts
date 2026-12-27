import { describe, expect, it } from "vitest";
import { classifyAddress } from "./addresses";

describe("what kind of place an address is", () => {
  it("knows the internet", () => {
    for (const address of [
      "93.184.216.34",
      "8.8.8.8",
      "172.32.0.1",
      "2606:4700::1111",
      "2001:db8::1",
    ]) {
      expect(classifyAddress(address), address).toBe("public");
    }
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

  it("knows where a check has no business: link-local and the metadata addresses of cloud providers", () => {
    const addresses = [
      "169.254.169.254",
      "169.254.0.1",
      "fe80::1",
      "fe80::1%eth0",
      "febf::1",
      "100.100.100.200",
      "192.0.0.192",
      "fd00:ec2::254",
    ];
    for (const address of addresses) expect(classifyAddress(address), address).toBe("forbidden");
  });

  it("sees through an IPv4 address written as an IPv6 one", () => {
    expect(classifyAddress("::ffff:169.254.169.254")).toBe("forbidden");
    expect(classifyAddress("::ffff:a9fe:a9fe")).toBe("forbidden");
    expect(classifyAddress("64:ff9b::a9fe:a9fe")).toBe("forbidden");
    expect(classifyAddress("::ffff:127.0.0.1")).toBe("private");
    expect(classifyAddress("::ffff:10.0.0.7")).toBe("private");
    expect(classifyAddress("::ffff:93.184.216.34")).toBe("public");
  });

  it("takes what is not an address at all as forbidden", () => {
    for (const text of ["", "example.com", "169.254.169.254.example.com", "0x7f.1", "2130706433"]) {
      expect(classifyAddress(text), text).toBe("forbidden");
    }
  });
});
