import { describe, expect, it } from "vitest";
import { resolveLocale } from "./locale";

describe("which language a visitor sees", () => {
  it("uses the language the visitor chose, over the browser's", () => {
    expect(resolveLocale({ chosen: "es", acceptLanguage: "en-US,en;q=0.9" })).toBe("es");
  });

  it("uses the browser language when the visitor has not chosen one", () => {
    expect(resolveLocale({ acceptLanguage: "es-ES,es;q=0.9,en;q=0.8" })).toBe("es");
  });

  it("respects the browser's order of preference, not the order in the header", () => {
    expect(resolveLocale({ acceptLanguage: "en;q=0.3, es;q=0.9" })).toBe("es");
  });

  it("skips browser languages Vigía does not have", () => {
    expect(resolveLocale({ acceptLanguage: "fr-FR,fr;q=0.9,es;q=0.5" })).toBe("es");
  });

  it("uses the installation's default language over the browser's", () => {
    expect(resolveLocale({ instanceDefault: "es", acceptLanguage: "en-US,en;q=0.9" })).toBe("es");
  });

  it("lets the visitor's own choice win over the installation's default", () => {
    expect(resolveLocale({ chosen: "en", instanceDefault: "es" })).toBe("en");
  });

  it("ignores an installation default Vigía does not have", () => {
    expect(resolveLocale({ instanceDefault: "de", acceptLanguage: "es" })).toBe("es");
  });

  it("ignores a chosen language Vigía does not have", () => {
    expect(resolveLocale({ chosen: "de", acceptLanguage: "es" })).toBe("es");
  });

  it("falls back to English when nothing matches", () => {
    expect(resolveLocale({ acceptLanguage: "fr-FR,de;q=0.8" })).toBe("en");
    expect(resolveLocale({})).toBe("en");
  });
});
