import { describe, expect, it } from "vitest";
import { readMonitorForm } from "./form-data";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("reading the new monitor form", () => {
  it("reads every field the user filled in", () => {
    const input = readMonitorForm(
      form({
        name: "Shop",
        url: "https://example.com",
        intervalSeconds: "45",
        timeoutSeconds: "5",
        acceptedStatusCodes: "200, 204",
        expectedText: "Add to cart",
        retries: "0",
        slowThresholdMs: "1500",
        certExpiryDays: "30",
      }),
    );

    expect(input).toEqual({
      name: "Shop",
      url: "https://example.com",
      intervalSeconds: 45,
      timeoutSeconds: 5,
      acceptedStatusCodes: "200, 204",
      expectedText: "Add to cart",
      retries: 0,
      slowThresholdMs: 1500,
      certExpiryDays: 30,
    });
  });

  it("leaves blank fields out so the defaults apply", () => {
    const input = readMonitorForm(
      form({ url: "https://example.com", intervalSeconds: " ", timeoutSeconds: "" }),
    );

    expect(input).toEqual({ url: "https://example.com" });
  });

  it("keeps a number that is not a number, so it is reported as invalid", () => {
    const input = readMonitorForm(form({ url: "https://example.com", intervalSeconds: "soon" }));

    expect(input.intervalSeconds).toBeNaN();
  });

  it("reads the channels that were ticked", () => {
    const data = form({ url: "https://example.com" });
    data.append("channelIds", "channel-1");
    data.append("channelIds", "channel-2");

    expect(readMonitorForm(data)).toEqual({
      url: "https://example.com",
      channelIds: ["channel-1", "channel-2"],
    });
  });

  it("treats a missing URL as empty", () => {
    expect(readMonitorForm(form({}))).toEqual({ url: "" });
  });
});
