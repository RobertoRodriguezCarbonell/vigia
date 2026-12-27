import { expect, type Page } from "@playwright/test";
import { sample } from "./sample";

/** Signs in as the owner the setup wizard's test created. The installation speaks Spanish by then. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(sample.admin.email);
  await page.getByLabel("Contraseña").fill(sample.admin.password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/$/);
}
