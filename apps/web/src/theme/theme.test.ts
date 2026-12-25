import { describe, expect, it } from "vitest";
import { resolveTheme } from "./theme";

describe("which theme a visitor sees", () => {
  it("uses the theme the visitor chose", () => {
    expect(resolveTheme("dark")).toBe("dark");
    expect(resolveTheme("light")).toBe("light");
  });

  it("follows the system when the visitor has not chosen one", () => {
    expect(resolveTheme(undefined)).toBe("system");
    expect(resolveTheme(null)).toBe("system");
  });

  it("follows the system when the remembered choice is not a theme", () => {
    expect(resolveTheme("sepia")).toBe("system");
  });
});
