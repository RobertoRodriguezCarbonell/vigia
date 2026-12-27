import { describe, expect, it } from "vitest";
import { originOf } from "./origin";

const headers = (values: Record<string, string>) => new Headers(values);

describe("the address the installation is reached at", () => {
  it("is what the server was asked for, over plain HTTP unless a proxy says otherwise", () => {
    expect(originOf(headers({ host: "localhost:3000" }))).toBe("http://localhost:3000");
  });

  it("is what the proxy in front was asked for", () => {
    const origin = originOf(
      headers({
        host: "web:3000",
        "x-forwarded-host": "status.example.com",
        "x-forwarded-proto": "https",
      }),
    );

    expect(origin).toBe("https://status.example.com");
  });

  it("takes the first of several proxies", () => {
    const origin = originOf(
      headers({
        host: "web:3000",
        "x-forwarded-host": "status.example.com, internal.example",
        "x-forwarded-proto": "https, http",
      }),
    );

    expect(origin).toBe("https://status.example.com");
  });

  it("does not take a protocol that is not one", () => {
    expect(originOf(headers({ host: "example.com", "x-forwarded-proto": "javascript" }))).toBe(
      "http://example.com",
    );
  });
});
