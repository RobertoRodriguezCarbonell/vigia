import { expect, test } from "@playwright/test";
import { E2E_PORT } from "../playwright.config";
import { signIn } from "./sign-in";

test.describe("the monitor form", () => {
  test("keeps the private network box as it was left, through a test and a save", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/monitors/new");
    const box = page.getByRole("checkbox", {
      name: "Esta dirección está dentro de mi red privada",
    });
    await expect(box).not.toBeChecked();

    // The app itself, at an address that says by itself that it is on this machine.
    await page.getByLabel("Dirección", { exact: true }).fill(`http://localhost:${E2E_PORT}/status`);
    await page.getByLabel("Nombre").fill("Panel interno");
    await box.click();
    await expect(box).toBeChecked();
    await page.getByRole("button", { name: "Probar" }).click();

    await expect(page.getByRole("main").getByRole("status")).toContainText("HTTP 200");
    // The form is reset after each attempt; the box is not.
    await expect(box).toBeChecked();

    await page.getByRole("button", { name: "Añadir monitor" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole("link", { name: "Panel interno" }).click();
    await page.getByRole("link", { name: "Editar" }).click();
    await expect(
      page.getByRole("checkbox", { name: "Esta dirección está dentro de mi red privada" }),
    ).toBeChecked();
  });

  test("says why when a check would end up where no check goes", async ({ page }) => {
    await signIn(page);
    await page.goto("/monitors/new");

    await page
      .getByLabel("Dirección", { exact: true })
      .fill("http://169.254.169.254/latest/meta-data/");
    await page.getByRole("button", { name: "Probar" }).click();

    await expect(page.getByRole("main").getByRole("status")).toContainText(
      "Refused: a link-local or cloud metadata address is not checked (169.254.169.254)",
    );
  });
});
