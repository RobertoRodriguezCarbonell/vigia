import { describe, expect, it } from "vitest";
import { checkTickAccess } from "./tick-access";

const SECRET = "a-long-secret-for-the-tick";

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://vigia.example/api/tick", { headers });
}

describe("access to the tick endpoint", () => {
  it("lets in a request that carries the secret as a bearer token", () => {
    expect(checkTickAccess(request({ authorization: `Bearer ${SECRET}` }), SECRET)).toBe("allowed");
  });

  it("refuses a request without the secret", () => {
    expect(checkTickAccess(request(), SECRET)).toBe("refused");
  });

  it("refuses a request with another secret", () => {
    const wrong = request({ authorization: "Bearer another-long-secret-here" });

    expect(checkTickAccess(wrong, SECRET)).toBe("refused");
  });

  it("refuses the secret sent without the bearer scheme", () => {
    expect(checkTickAccess(request({ authorization: SECRET }), SECRET)).toBe("refused");
  });

  it("is off while no secret is configured, even for a request that sends none", () => {
    expect(checkTickAccess(request(), undefined)).toBe("off");
    expect(checkTickAccess(request({ authorization: "Bearer " }), "")).toBe("off");
  });

  it("is off when the configured secret is too short to be safe", () => {
    expect(checkTickAccess(request({ authorization: "Bearer short" }), "short")).toBe("off");
  });
});
