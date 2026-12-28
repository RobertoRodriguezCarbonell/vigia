import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { sample } from "./sample";
import { signIn } from "./sign-in";

// A site of the test's own, to take down and bring back.
let site: Server;
let siteUrl: string;
let working = true;

test.beforeAll(async () => {
  site = createServer((_request, response) => {
    response.writeHead(working ? 200 : 503).end(working ? "ok" : "broken");
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  await new Promise((resolve) => site.close(resolve));
});

/** The row of one monitor on the dashboard. */
const row = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });

test("a monitor is created, goes down and recovers, and the dashboard shows each step", async ({
  page,
  request,
}) => {
  // Two waits for the monitor to be due again, half a minute each.
  test.setTimeout(150_000);
  /** Runs the engine once, as a scheduler outside would. */
  const tick = async () => {
    const response = await request.post("/api/tick", {
      headers: { authorization: `Bearer ${sample.tickSecret}` },
      timeout: 60_000,
    });
    expect(response.status()).toBe(200);
  };
  const name = "Tienda en pruebas";

  // Created from the form, as its owner would.
  await signIn(page);
  await page.getByRole("link", { name: "Añadir monitor" }).click();
  await page.getByLabel("Dirección", { exact: true }).fill(siteUrl);
  await page.getByLabel("Nombre").fill(name);
  await page.getByLabel("Comprobar cada (segundos)").fill("30");
  // One failed check is an outage: nothing to wait for between retries.
  await page.getByLabel("Reintentos").fill("0");
  await page.getByRole("button", { name: "Añadir monitor" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(row(page, name)).toContainText("Pendiente");

  // The engine runs: the site answers.
  await tick();
  await page.reload();
  await expect(row(page, name)).toContainText("Arriba");
  await expect(row(page, name)).toContainText("HTTP 200");

  // The site breaks. The monitor is checked again when it is due, half a minute later.
  working = false;
  await expect
    .poll(
      async () => {
        await tick();
        await page.reload();
        return row(page, name).innerText();
      },
      { timeout: 60_000, intervals: [5_000] },
    )
    .toContain("Caído");
  await expect(row(page, name)).toContainText("HTTP 503");
  await page.goto("/incidents");
  const incident = page.getByRole("listitem").filter({ hasText: name });
  await expect(incident).toContainText("Sigue caído");
  await expect(incident).toContainText("HTTP 503");

  // The site comes back.
  working = true;
  await page.goto("/");
  await expect
    .poll(
      async () => {
        await tick();
        await page.reload();
        return row(page, name).innerText();
      },
      { timeout: 60_000, intervals: [5_000] },
    )
    .toContain("Arriba");

  // The outage is over, and it is on record with how long it lasted.
  await page.goto("/incidents");
  await expect(incident).toContainText("Resuelto");
  await expect(incident).not.toContainText("Sigue caído");
  await expect(incident).toContainText("HTTP 503");
});
