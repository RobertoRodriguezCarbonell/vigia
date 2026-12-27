import { describe, expect, it } from "vitest";
import { pageNumber } from "./paging";

describe("the page asked for", () => {
  it("is the number in the address", () => {
    expect(pageNumber("1")).toBe(1);
    expect(pageNumber("12")).toBe(12);
  });

  it("is the first one when the address names none", () => {
    expect(pageNumber(undefined)).toBe(1);
    expect(pageNumber("")).toBe(1);
  });

  it("is the first one when what the address names is not a page", () => {
    for (const text of ["0", "-2", "1.5", "two", "1e3", " 3", "9999999"]) {
      expect(pageNumber(text)).toBe(1);
    }
  });
});
