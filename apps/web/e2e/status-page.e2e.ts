import { expect, type Page, test } from "@playwright/test";
import { sample } from "./sample";

/** The row of one service on the status page. */
const service = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

test.describe("the public status page", () => {
  test("is open to anyone, in the installation's language, under the name its owner gave it", async ({
    page,
  }) => {
    const response = await page.goto("/status");

    expect(response?.status()).toBe(200);
    // Nobody signed in, and nobody was sent to.
    await expect(page).toHaveURL(/\/status$/);
    await expect(page).toHaveTitle(sample.pageName);
    await expect(page.getByRole("banner")).toContainText(sample.pageName);
    // The installation speaks Spanish, whatever the browser asks for.
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 servicio está caído");
  });

  test("shows the logo its owner uploaded", async ({ page }) => {
    await page.goto("/status");

    const logo = page.getByRole("banner").locator("img");
    await expect(logo).toBeVisible();
    const loaded = await logo.evaluate((image: HTMLImageElement) => image.naturalWidth);
    expect(loaded).toBeGreaterThan(0);
  });

  test("says how each chosen service is doing now, and leaves the others out", async ({ page }) => {
    await page.goto("/status");

    await expect(service(page, sample.services.up)).toContainText("Funciona");
    await expect(service(page, sample.services.down)).toContainText("Caído");
    await expect(service(page, sample.services.degraded)).toContainText("Funciona, con problemas");
    await expect(page.getByText(sample.hidden)).toHaveCount(0);
  });

  test("draws the last 90 days of each service, with the days without data in grey", async ({
    page,
  }) => {
    await page.goto("/status");
    const shop = service(page, sample.services.up);
    const bars = shop.locator("[data-tone]");

    await expect(bars).toHaveCount(90);
    // Oldest first: before the monitor existed there is nothing to say.
    await expect(bars.first()).toHaveAttribute("data-tone", "none");
    // Four days ago fine, three days ago an outage, two days ago nothing ran, yesterday and today fine.
    const lastFive = await bars.evaluateAll((all) =>
      all.slice(-5).map((bar) => bar.getAttribute("data-tone")),
    );
    expect(lastFive).toEqual(["up", "down", "none", "up", "up"]);

    // Grey is really grey, and not the colour of a day that went well.
    const colourOf = (tone: string) =>
      shop
        .locator(`[data-tone="${tone}"]`)
        .first()
        .evaluate((bar) => getComputedStyle(bar).backgroundColor);
    expect(await colourOf("none")).not.toBe(await colourOf("up"));
    expect(await colourOf("down")).not.toBe(await colourOf("up"));

    await expect(bars.nth(87)).toHaveAttribute("title", /sin datos$/);
    await expect(shop.getByRole("img")).toHaveAttribute(
      "aria-label",
      /de disponibilidad en los últimos 90 días$/,
    );
  });

  test("lists the recent incidents with how long they lasted, in plain words", async ({ page }) => {
    await page.goto("/status");
    const incidents = page
      .getByRole("region")
      .or(page.locator("section"))
      .filter({ has: page.getByRole("heading", { name: "Incidentes recientes" }) });

    await expect(incidents.getByText(`${sample.services.down} está caído`)).toBeVisible();
    await expect(
      incidents.getByText(`${sample.services.up} estuvo caído 12 minutos`),
    ).toBeVisible();
  });

  test("says nothing of where a monitor points or of what its checks said", async ({ page }) => {
    await page.goto("/status");

    const html = await page.content();
    for (const secret of sample.private) expect(html, secret).not.toContain(secret);
  });

  test("only reads: there is nothing to sign in with, to write or to change", async ({ page }) => {
    await page.goto("/status");

    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Avisos|Ajustes|Incidentes/ })).toHaveCount(0);
    // The only buttons are the ones every visitor has, at the top: three for the theme, two for the language.
    await expect(page.getByRole("banner").getByRole("button")).toHaveCount(5);
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("link")).toHaveCount(0);
  });

  test("offers the visitor another language", async ({ page }) => {
    await page.goto("/status");

    await page.getByRole("button", { name: "English" }).click();

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 service is down");
    await expect(service(page, sample.services.up)).toContainText("Working");
    await expect(page.getByText(`${sample.services.up} was down for 12 minutes`)).toBeVisible();
    await expect(page).toHaveURL(/\/status$/);
  });
});

/** The smallest PNG there is, in another colour than the one the page starts with. */
const ANOTHER_LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// One after the other: the second signs in with the account the first creates.
test.describe
  .serial("the owner", () => {
    test("can take the page down and put it back", async ({ page, browser }) => {
      // The first visit to a new installation creates its only account.
      await page.goto("/setup");
      await page.getByLabel("Código de instalación").fill(sample.setupCode);
      await page.getByLabel("Email").fill(sample.admin.email);
      await page.getByLabel("Contraseña").fill(sample.admin.password);
      await page.getByRole("button", { name: "Crear cuenta" }).click();
      await expect(page).toHaveURL(/\/$/);

      await page.getByRole("link", { name: "Página de estado" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Página de estado");
      const publish = page.getByLabel("Publicar la página de estado");
      await expect(publish).toBeChecked();

      await publish.uncheck();
      await page.getByRole("button", { name: "Guardar" }).click();
      await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

      // Someone who is not signed in: a browser of their own.
      const visitor = await (await browser.newContext()).newPage();
      expect((await visitor.goto("/status"))?.status()).toBe(404);
      await expect(visitor.getByText(sample.pageName)).toHaveCount(0);
      // Asked for, not opened: there is no page to open at an address with nothing behind it.
      expect((await visitor.request.get("/status/logo")).status()).toBe(404);

      await page.getByLabel("Publicar la página de estado").check();
      await page.getByRole("button", { name: "Guardar" }).click();
      await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

      expect((await visitor.goto("/status"))?.status()).toBe(200);
      await expect(visitor.getByRole("banner")).toContainText(sample.pageName);
      await visitor.context().close();
    });

    test("can change the logo, and is told when a file is not an image", async ({ page }) => {
      await page.goto("/login");
      await page.getByLabel("Email").fill(sample.admin.email);
      await page.getByLabel("Contraseña").fill(sample.admin.password);
      await page.getByRole("button", { name: "Iniciar sesión" }).click();
      await expect(page).toHaveURL(/\/$/);
      await page.goto("/settings/status-page");
      const logoOnPage = async () => (await page.request.get("/status/logo")).body();
      const before = await logoOnPage();

      await page.getByLabel("Imagen").setInputFiles({
        name: "not-a-logo.png",
        mimeType: "image/png",
        buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>"),
      });
      await page.getByRole("button", { name: "Subir logo" }).click();
      await expect(
        page.getByText("Ese archivo no es una imagen PNG, JPEG, GIF o WebP."),
      ).toBeVisible();
      expect((await logoOnPage()).equals(before)).toBe(true);

      await page.getByLabel("Imagen").setInputFiles({
        name: "logo.png",
        mimeType: "image/png",
        buffer: ANOTHER_LOGO,
      });
      await page.getByRole("button", { name: "Subir logo" }).click();
      await expect(page.getByText("Logo guardado")).toBeVisible();
      expect((await logoOnPage()).equals(ANOTHER_LOGO)).toBe(true);

      // A file past the limit is turned away before it is sent.
      await page.getByLabel("Imagen").setInputFiles({
        name: "huge.png",
        mimeType: "image/png",
        buffer: Buffer.concat([ANOTHER_LOGO, Buffer.alloc(300 * 1024)]),
      });
      await expect(page.getByText(/Esa imagen es demasiado grande/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Subir logo" })).toBeDisabled();
    });

    test("cannot publish a monitor under a name that is where it points", async ({
      page,
      browser,
    }) => {
      await page.goto("/login");
      await page.getByLabel("Email").fill(sample.admin.email);
      await page.getByLabel("Contraseña").fill(sample.admin.password);
      await page.getByRole("button", { name: "Iniciar sesión" }).click();
      await expect(page).toHaveURL(/\/$/);
      await page.goto("/settings/status-page");

      await page.getByRole("checkbox", { name: sample.unnamed, exact: true }).check();
      await page.getByRole("button", { name: "Guardar" }).click();
      await expect(page.getByText(/sin él, la página mostraría adónde apunta/)).toBeVisible();

      const visitor = await (await browser.newContext()).newPage();
      await visitor.goto("/status");
      expect(await visitor.content()).not.toContain("corp.example");

      // What was ticked is still ticked: only the name was missing.
      await expect(page.getByRole("checkbox", { name: sample.unnamed, exact: true })).toBeChecked();
      await page.getByLabel(`Nombre público de ${sample.unnamed}`).fill("Cola de pedidos");
      await page.getByRole("button", { name: "Guardar" }).click();
      await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

      await visitor.goto("/status");
      await expect(service(visitor, "Cola de pedidos")).toContainText("Funciona");
      expect(await visitor.content()).not.toContain("corp.example");
      await visitor.context().close();
    });
  });
