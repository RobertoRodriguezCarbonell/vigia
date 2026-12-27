import { describe, expect, it } from "vitest";
import { readRetentionForm } from "./form-data";

function form(retentionDays?: string): FormData {
  const data = new FormData();
  if (retentionDays !== undefined) data.set("retentionDays", retentionDays);
  return data;
}

describe("reading the retention form", () => {
  it("reads the number of days", () => {
    expect(readRetentionForm(form(" 45 "))).toEqual({ typed: " 45 ", retentionDays: 45 });
  });

  it.each(["", "  ", "a month"])("has no number of days for %j", (typed) => {
    expect(readRetentionForm(form(typed))).toEqual({ typed, retentionDays: Number.NaN });
  });

  it("has no number of days when the field is missing", () => {
    expect(readRetentionForm(form())).toEqual({ typed: "", retentionDays: Number.NaN });
  });
});
