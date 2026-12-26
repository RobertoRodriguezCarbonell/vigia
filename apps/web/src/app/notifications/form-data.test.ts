import { describe, expect, it } from "vitest";
import { readChannelForm, readIds } from "./form-data";

describe("reading the new channel form", () => {
  it("reads the name, the address and the monitors that were ticked", () => {
    const data = new FormData();
    data.set("name", " On-call ");
    data.set("url", "https://hooks.example.com/vigia");
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", "monitor-2");

    expect(readChannelForm(data)).toEqual({
      type: "webhook",
      name: " On-call ",
      config: { url: "https://hooks.example.com/vigia" },
      monitorIds: ["monitor-1", "monitor-2"],
    });
  });

  it("treats missing fields as empty", () => {
    expect(readChannelForm(new FormData())).toEqual({
      type: "webhook",
      name: "",
      config: { url: "" },
      monitorIds: [],
    });
  });

  it("ignores anything that is not text among the ticked boxes", () => {
    const data = new FormData();
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", new Blob(["x"]));

    expect(readIds(data, "monitorIds")).toEqual(["monitor-1"]);
  });
});
