import { expect, test } from "@playwright/test";
import { sample } from "./sample";
import { signIn } from "./sign-in";

// One after the other: each starts from where the one before left the installation.
test.describe
  .serial("the setup wizard", () => {
    test("takes a new installation from nothing to a first monitor", async ({ page, browser }) => {
      // Whatever is opened first leads to the wizard: there is no account yet.
      await page.goto("/");
      await expect(page).toHaveURL(/\/setup$/);

      // Step 1: the language. The browser asks for English, so that is what the wizard starts in.
      await expect(page.getByText("Step 1 of 4")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose the language");
      await page.getByRole("main").getByRole("button", { name: "Español" }).click();

      // Step 2: the account, in the language just chosen.
      await expect(page).toHaveURL(/\/setup\?step=account$/);
      await expect(page.locator("html")).toHaveAttribute("lang", "es");
      await expect(page.getByText("Paso 2 de 4")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Crea la cuenta de administrador",
      );

      // Without the setup code there is no account.
      await page.getByLabel("Código de instalación").fill("not-the-setup-code");
      await page.getByLabel("Email").fill(sample.admin.email);
      await page.getByLabel("Contraseña").fill(sample.admin.password);
      await page.getByRole("button", { name: "Crear cuenta" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "código de instalación",
      );
      await expect(page).toHaveURL(/\/setup/);

      await page.getByLabel("Código de instalación").fill(sample.setupCode);
      await page.getByLabel("Contraseña").fill(sample.admin.password);
      await page.getByRole("button", { name: "Crear cuenta" }).click();

      // Step 3: the first monitor, with what is wrong said in plain words.
      await expect(page).toHaveURL(/\/setup\/monitor$/);
      await expect(page.getByText("Paso 3 de 4")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Añade tu primer monitor");
      await page.getByLabel("Dirección de tu web").fill("tienda");
      await page.getByRole("button", { name: "Añadir monitor" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "Escribe una dirección completa que empiece por http:// o https://.",
      );

      await page.getByLabel("Dirección de tu web").fill(sample.firstMonitor.url);
      await page.getByLabel("Nombre").fill(sample.firstMonitor.name);
      await page.getByRole("button", { name: "Añadir monitor" }).click();

      // Step 4: a notification channel is offered, and can be left for later.
      await expect(page).toHaveURL(/\/setup\/notifications$/);
      await expect(page.getByText("Paso 4 de 4")).toBeVisible();
      await expect(page.getByRole("button", { name: "Añadir canal y terminar" })).toBeVisible();
      await page.getByRole("button", { name: "Saltar y terminar" }).click();

      // The wizard ends at the dashboard, with the monitor it added.
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Monitores");
      await expect(page.getByRole("link", { name: sample.firstMonitor.name })).toBeVisible();

      // And it does not come back: not for the owner, not for anyone else.
      await page.goto("/setup/monitor");
      await expect(page).toHaveURL(/\/$/);
      await page.goto("/setup");
      await expect(page).toHaveURL(/\/$/);
      const visitor = await (await browser.newContext()).newPage();
      await visitor.goto("/setup");
      await expect(visitor).toHaveURL(/\/login$/);
      await visitor.goto("/setup/notifications");
      await expect(visitor).toHaveURL(/\/login$/);
      // The language chosen in the first step is now the installation's, for a browser that asks for English too.
      await expect(visitor.locator("html")).toHaveAttribute("lang", "es");
      await visitor.context().close();
    });

    test("adds a notification channel when the owner wants one", async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(page);
      // Back at the last step, as the browser that has just created the account is.
      await context.addCookies([
        {
          name: "vigia_setup",
          value: "1",
          domain: new URL(baseURL as string).hostname,
          path: "/setup",
        },
      ]);
      await page.goto("/setup/notifications");
      await expect(page.getByText("Paso 4 de 4")).toBeVisible();

      await page.getByRole("radio", { name: "Webhook" }).click();
      await page.getByLabel("Dirección").fill("not an address");
      await page.getByRole("button", { name: "Añadir canal y terminar" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText("http:// o https://");
      await expect(page).toHaveURL(/\/setup\/notifications$/);

      await page.getByLabel("Dirección").fill(sample.firstChannel);
      await page.getByRole("button", { name: "Añadir canal y terminar" }).click();

      await expect(page).toHaveURL(/\/$/);
      await page.goto("/notifications");
      await expect(page.getByText(sample.firstChannel)).toBeVisible();
      // Done: the wizard is over for this browser as well.
      await page.goto("/setup/notifications");
      await expect(page).toHaveURL(/\/$/);
    });
  });
