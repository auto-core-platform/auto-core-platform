import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";
import deCommon from "../../../locales/de/common.json" with { type: "json" };

const contacts = DE_FINANCE.vendors.detail.contacts;
const DE_DISCARD = deCommon.discardChanges;
const VENDOR_ID = "vendor-contacts-1";

type SavedBody = Record<string, unknown>;

async function mockVendor(page: Page, overrides: Record<string, unknown>, options: { failSave?: boolean } = {}) {
  let vendor = {
    ...createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct" }),
    purchase_orders: [],
    purchase_invoices: [],
    contacts: [],
    ...overrides,
  };
  const saved: SavedBody[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) => route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), async (route) => {
    if (route.request().method() === "PUT") {
      if (options.failSave) {
        await route.fulfill({ status: 500, json: { message: "boom" } });
        return;
      }
      const body = route.request().postDataJSON() as SavedBody;
      saved.push(body);
      vendor = { ...vendor, ...body };
    }
    await route.fulfill({ json: vendor });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  return saved;
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1830 vendor contacts (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN a vendor has phone and contact persons THEN tel and mailto links are shown (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, {
        email: "info@bosch.example",
        phone: "+43 1 234 567",
        contacts: [{ name: "Huber", role: "Außendienst", phone: "+43 664 111 222", email: "huber@bosch.example" }],
      });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const phone = page.getByRole("link", { name: "+43 1 234 567" });
      await expect(phone).toHaveAttribute("href", "tel:+431234567");
      await expect(page.getByRole("link", { name: "info@bosch.example" })).toHaveAttribute("href", "mailto:info@bosch.example");
      await expect(page.getByRole("link", { name: "+43 664 111 222" })).toHaveAttribute("href", "tel:+43664111222");
      await expect(page.getByRole("link", { name: "huber@bosch.example" })).toHaveAttribute("href", "mailto:huber@bosch.example");
      await expect(page.getByText("Huber · Außendienst")).toBeVisible();
      if (viewport.width < 768) {
        const box = await phone.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      }
      await testInfo.attach(`vendor-contacts-links-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN a vendor has no phone and no contact persons THEN empty hints are shown (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, { phone: null });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await expect(page.getByText(contacts.noPhone)).toBeVisible();
      await expect(page.getByText(contacts.none)).toBeVisible();
      await testInfo.attach(`vendor-contacts-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN phone and a contact person are entered via the pencil THEN they are saved and shown as links (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const saved = await mockVendor(page, { phone: null });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.getByRole("button", { name: contacts.edit }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(contacts.phone, { exact: true }).fill("+43 1 999");
      await dialog.getByRole("button", { name: contacts.add }).click();
      await dialog.getByLabel(contacts.name).fill("Maier");
      await dialog.getByLabel(contacts.role).fill("Buchhaltung");
      await dialog.getByLabel(`${contacts.personN.replace("{{n}}", "1")}: ${contacts.personPhone}`, { exact: true }).fill("+43 1 555");
      await testInfo.attach(`vendor-contacts-edit-dialog-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await dialog.getByRole("button", { name: DE_FINANCE.actions.save }).click();

      await expect(page.getByRole("link", { name: "+43 1 999" })).toHaveAttribute("href", "tel:+431999");
      await expect(page.getByText("Maier · Buchhaltung")).toBeVisible();
      expect(saved[0]).toMatchObject({ phone: "+43 1 999", contacts: [{ name: "Maier", role: "Buchhaltung", phone: "+43 1 555", email: null }] });
      await testInfo.attach(`vendor-contacts-saved-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the phone or e-mail link is clicked THEN no edit field opens (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, { phone: "+43 1 234 567" });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.evaluate(() => document.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("a[href^='tel:'],a[href^='mailto:']")) e.preventDefault(); }, true));
      await page.getByRole("link", { name: "+43 1 234 567" }).click();
      await page.getByRole("link", { name: "vendor@bosch.com" }).click();
      await expect(page.locator("input[type=tel], input[type=email]")).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await testInfo.attach(`vendor-contacts-link-click-no-edit-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    if (viewport.width === 375) {
      test("WHEN a contact with only role and phone is saved THEN it is still there after a reload", async ({ page }, testInfo) => {
        const errors = trackErrors(page);
        const saved = await mockVendor(page, { phone: null });
        await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

        await page.getByRole("button", { name: contacts.edit }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: contacts.add }).click();
        await dialog.getByLabel(contacts.role).fill("Bestellannahme");
        await dialog.getByLabel(`${contacts.personN.replace("{{n}}", "1")}: ${contacts.personPhone}`, { exact: true }).fill("+43 1 555");
        await dialog.getByRole("button", { name: DE_FINANCE.actions.save }).click();
        await expect(dialog).toBeHidden();
        expect(saved[0]).toMatchObject({ contacts: [{ name: "", role: "Bestellannahme", phone: "+43 1 555" }] });
        await page.reload();

        await expect(page.getByRole("link", { name: "+43 1 555" })).toBeVisible();
        await expect(page.getByText("Bestellannahme", { exact: true })).toBeVisible();
        await testInfo.attach("vendor-contact-role-only-reloaded-de-375", { body: await page.screenshot(), contentType: "image/png" });
        expect(errors).toEqual([]);
      });
    }

    test(`WHEN saving fails THEN the dialog stays open and an error is shown (${viewport.name})`, async ({ page }, testInfo) => {
      await mockVendor(page, { phone: null }, { failSave: true });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.getByRole("button", { name: contacts.edit }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(contacts.phone, { exact: true }).fill("+43 1 999");
      await dialog.getByRole("button", { name: DE_FINANCE.actions.save }).click();

      await expect(page.getByText(contacts.saveFailed)).toBeVisible();
      await expect(dialog).toBeVisible();
      await testInfo.attach(`vendor-contacts-save-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  });
}

test("WHEN the changed contact dialog gets Esc or a click beside it THEN it asks before closing (AUT-3709)", async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const saved = await mockVendor(page, { phone: null });
  await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);
  const dialog = page.getByRole("dialog");
  const question = page.getByRole("alertdialog");
  const keep = async () => {
    await question.getByRole("button", { name: DE_DISCARD.keep }).click();
    await expect(question).toHaveCount(0);
    await expect(dialog.getByLabel(contacts.phone, { exact: true })).toHaveValue("+43 1 999");
  };

  await page.getByRole("button", { name: contacts.edit }).click();
  await dialog.getByLabel(contacts.phone, { exact: true }).fill("+43 1 999");
  await page.keyboard.press("Escape");
  await expect(question).toContainText(DE_DISCARD.title);
  await testInfo.attach("vendor-contacts-discard-question-de-375", { body: await page.screenshot(), contentType: "image/png" });
  await keep();

  // Above the dialog, on the dimmed page.
  await page.mouse.click(8, 8);
  await expect(question).toContainText(DE_DISCARD.title);
  await keep();

  expect(saved).toEqual([]);
  expect(errors).toEqual([]);
});
