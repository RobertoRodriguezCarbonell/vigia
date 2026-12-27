import { describe, expect, it } from "vitest";
import { publicNameField, readLogoFile, readStatusPageForm } from "./form-data";

describe("reading the status page form", () => {
  it("reads whether it is published, its name and the monitors that were ticked", () => {
    const data = new FormData();
    data.set("enabled", "on");
    data.set("name", " Acme status ");
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", "monitor-2");

    expect(readStatusPageForm(data)).toEqual({
      enabled: true,
      name: " Acme status ",
      monitorIds: ["monitor-1", "monitor-2"],
      publicNames: {},
    });
  });

  it("takes a box that was not ticked, and so not sent, as off", () => {
    expect(readStatusPageForm(new FormData())).toEqual({
      enabled: false,
      name: "",
      monitorIds: [],
      publicNames: {},
    });
  });

  it("reads the public name typed for each monitor, ticked or not", () => {
    const data = new FormData();
    data.append("monitorIds", "monitor-1");
    data.set(publicNameField("monitor-1"), " Shop ");
    data.set(publicNameField("monitor-2"), "");
    data.set("publicName.", "nobody's");
    data.set(publicNameField("monitor-3"), new Blob(["x"]));

    expect(readStatusPageForm(data).publicNames).toEqual({
      "monitor-1": " Shop ",
      "monitor-2": "",
    });
  });

  it("ignores anything that is not text among the ticked boxes", () => {
    const data = new FormData();
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", new Blob(["x"]));

    expect(readStatusPageForm(data).monitorIds).toEqual(["monitor-1"]);
  });
});

describe("reading the logo form", () => {
  it("reads the file that was chosen", () => {
    const data = new FormData();
    data.set("logo", new File([Uint8Array.from([1, 2, 3])], "logo.png"));

    expect(readLogoFile(data)?.size).toBe(3);
  });

  it("takes an empty file, which is what an empty field sends, as none", () => {
    const empty = new FormData();
    empty.set("logo", new File([], ""));
    const text = new FormData();
    text.set("logo", "logo.png");

    expect(readLogoFile(empty)).toBeNull();
    expect(readLogoFile(text)).toBeNull();
    expect(readLogoFile(new FormData())).toBeNull();
  });
});
