import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  openQuickRegisterDialog,
  watchForErrors,
} from "./helpers/quick-register";
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };

const qr = deWorkshop.quickRegister;

async function openDialog(page: Page, values: Record<string, string>) {
  return openQuickRegisterDialog(
    page,
    deWorkshop.intakeDashboard.quickRegister,
    {
      [qr.make]: "Opel",
      [qr.model]: "Astra",
      [qr.year]: "2015",
      [qr.firstName]: "Erika",
      [qr.lastName]: "Neukundin",
      [qr.phone]: "0676 5550001",
      ...values,
    },
  );
}

test.describe("AUT-1948: Schnellanlage ohne FIN", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("registers with the plate only and sends no VIN", async ({
    page,
  }, testInfo) => {
    let body: Record<string, unknown> | undefined;
    const problems = watchForErrors(page);
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/register"),
      async (route) => {
        body = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({ status: 201, json: { id: "veh-1" } });
      },
    );
    const dialog = await openDialog(page, { [qr.plate]: "W-778NEU" });
    await dialog.getByRole("button", { name: qr.register }).click();

    const toast = page.getByText(qr.success);
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCSS("opacity", "1");
    await testInfo.attach("quick-register-plate-only-success-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(body).toMatchObject({ plate: "W-778NEU" });
    expect(body).not.toHaveProperty("vin");
    expect(problems, "console, page and network errors").toEqual([]);
  });

  test("without plate and VIN shows the field error", async ({
    page,
  }, testInfo) => {
    let called = false;
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/register"),
      async (route) => {
        called = true;
        await route.fulfill({ status: 201, json: { id: "veh-1" } });
      },
    );
    const dialog = await openDialog(page, {});
    await dialog.getByRole("button", { name: qr.register }).click();

    await expect(dialog.getByText(qr.plateOrVinRequired)).toBeVisible();
    expect(called).toBe(false);
    await testInfo.attach("quick-register-plate-or-vin-required-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
