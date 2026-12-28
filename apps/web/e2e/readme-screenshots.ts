import path from "node:path";
import { type Page, test } from "@playwright/test";
import { showcase } from "./showcase";

const picture = (name: string) =>
  path.join(import.meta.dirname, "../../../docs/screenshots", `${name}.png`);

/** The page as a visitor sees it: settled, and without the badge only developers get. */
async function settle(page: Page): Promise<void> {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
}

test("the pictures in the README", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(showcase.admin.email);
  await page.getByLabel("Password").fill(showcase.admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/$/);
  await settle(page);
  await page.screenshot({ path: picture("dashboard") });

  await page.getByRole("link", { name: showcase.detailed, exact: true }).click();
  await page.waitForURL(/\/monitors\//);
  await settle(page);
  // The top of the page: how it is doing, its availability, the chart and the incidents.
  await page.setViewportSize({ width: 1000, height: 1230 });
  await settle(page);
  await page.screenshot({ path: picture("monitor") });
  await page.setViewportSize({ width: 1000, height: 900 });

  await page.goto("/status");
  await settle(page);
  await page.screenshot({ path: picture("status-page"), fullPage: true });
});
