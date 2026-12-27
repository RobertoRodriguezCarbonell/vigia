import { afterEach, describe, expect, it, vi } from "vitest";
import { open, seal } from "./secrets";

describe("stored credentials", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("gives back what was sealed", () => {
    const sealed = seal({ url: "https://hooks.example.com/s3cret-token" });

    expect(open(sealed)).toEqual({ url: "https://hooks.example.com/s3cret-token" });
  });

  it("stores nothing readable", () => {
    const sealed = seal({ password: "hunter2-hunter2" });

    expect(sealed).not.toContain("hunter2");
    expect(sealed).not.toContain("password");
  });

  it("seals the same value differently each time", () => {
    expect(seal({ url: "https://example.com/" })).not.toBe(seal({ url: "https://example.com/" }));
  });

  it("cannot be opened once VIGIA_SECRET changes", () => {
    const sealed = seal({ password: "hunter2-hunter2" });
    vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

    expect(open(sealed)).toBeNull();
  });

  it("does not open a value that was tampered with", () => {
    const sealed = seal({ password: "hunter2-hunter2" });
    const last = sealed.at(-1) === "A" ? "B" : "A";

    expect(open(sealed.slice(0, -1) + last)).toBeNull();
  });

  it("does not open something that was never sealed", () => {
    expect(open('{"url":"https://example.com/"}')).toBeNull();
  });

  it("refuses to seal without a VIGIA_SECRET of at least 32 characters", () => {
    vi.stubEnv("VIGIA_SECRET", "too-short");

    expect(() => seal({ password: "hunter2-hunter2" })).toThrow(/VIGIA_SECRET/);
  });
});
