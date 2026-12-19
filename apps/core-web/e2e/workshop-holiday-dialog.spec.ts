import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { DE_SETTINGS } from "./helpers/de-settings";
import { createMockFinanceSettings } from "./utils/mock-factories";

const DIALOG = DE_SETTINGS.workshopHours.holidayDialog;
const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function mockHours(
  page: Page,
  onPost: (body: unknown) => { status: number; body: unknown },
) {
  const posts: unknown[] = [];
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/finance/settings"),
    (route) => route.fulfill(json(createMockFinanceSettings())),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/settings"),
    (route) =>
      route.fulfill(
        json({
          timezone: "Europe/Vienna",
          slotMinutes: 30,
          holidayCountryIso: "AT",
          holidaySubdivisionCode: null,
          openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            isClosed: weekday === 7,
            openTime: "07:30",
            closeTime: "17:00",
            breakStart: null,
            breakEnd: null,
          })),
        }),
      ),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/holidays/impact"),
    (route) => route.fulfill(json({ total: 0, conflicts: [] })),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/holidays"),
    async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as unknown;
        posts.push(body);
        const result = onPost(body);
        await route.fulfill(json(result.body, result.status));
        return;
      }
      await route.fulfill(json({ data: [] }));
    },
  );
  return posts;
}

async function openDialog(page: Page, width: number) {
  await page.clock.setFixedTime(new Date("2026-12-07T10:00:00.000Z"));
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/settings/hours");
  await page
    .getByRole("button", {
      name: DE_SETTINGS.workshopHours.holidays.createButton,
    })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

async function fillHoliday(page: Page, name: string, date: string) {
  await page.getByLabel(DIALOG.name, { exact: true }).fill(name);
  await page.getByLabel(DIALOG.date, { exact: true }).fill(date);
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test.describe("AUT-2158 Feiertag-Dialog", () => {
  for (const width of [1280, 375]) {
    test(`WHEN the day already has a holiday THEN the date field names it and the dialog stays open (${width}px)`, async ({
      page,
    }, testInfo) => {
      const posts = await mockHours(page, () => ({
        status: 409,
        body: {
          code: "WORKSHOP_HOLIDAY_DATE_TAKEN",
          message:
            'Holiday "Heiligabend verkürzt" already exists on 24.12.2026',
          existingName: "Heiligabend verkürzt",
          existingDate: "24.12.2026",
        },
      }));
      await openDialog(page, width);
      await fillHoliday(page, "Doppelt", "24.12.2026");
      await page
        .getByRole("button", { name: DIALOG.create, exact: true })
        .click();

      const error = page.locator("#holiday-date-error");
      await expect(error).toHaveText(
        "Am 24.12.2026 ist bereits „Heiligabend verkürzt“ eingetragen.",
      );
      await expect(
        page.getByLabel(DIALOG.date, { exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(posts).toHaveLength(1);
      await attach(page, testInfo, `holiday-date-taken-de-${width}`);
    });
  }

  test("WHEN the date is in the past THEN saving asks first and a second click saves", async ({
    page,
  }, testInfo) => {
    const posts = await mockHours(page, () => ({ status: 201, body: {} }));
    await openDialog(page, 375);
    await fillHoliday(page, "Vergangen", "01.01.2020");
    await page
      .getByRole("button", { name: DIALOG.create, exact: true })
      .click();

    await expect(page.locator("#holiday-date-past")).toHaveText(
      DIALOG.pastWarning,
    );
    expect(posts).toHaveLength(0);
    const confirm = page.getByRole("button", {
      name: DIALOG.saveAnyway,
      exact: true,
    });
    expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      43.5,
    );
    await attach(page, testInfo, "holiday-past-warning-de-375");

    await confirm.click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({
      name: "Vergangen",
      observedOn: "2020-01-01",
    });
  });

  test("WHEN the date is today or later THEN it saves without a question", async ({
    page,
  }, testInfo) => {
    const posts = await mockHours(page, () => ({ status: 201, body: {} }));
    await openDialog(page, 1280);
    await fillHoliday(page, "Heiligabend", "24.12.2026");
    await page
      .getByRole("button", { name: DIALOG.create, exact: true })
      .click();
    await expect.poll(() => posts.length).toBe(1);
    await expect(page.locator("#holiday-date-past")).toHaveCount(0);
    await attach(page, testInfo, 'holiday-future-saved-de-1280');
  });
});

test.describe("AUT-2617 Feiertag-Dialog ohne Erklärtext", () => {
  for (const width of [1280, 375]) {
    test(`WHEN the dialog opens THEN no explanatory text sits under the title (${width}px)`, async ({ page }, testInfo) => {
      await mockHours(page, () => ({ status: 201, body: {} }));
      await openDialog(page, width);
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: DIALOG.createTitle })).toBeVisible();
      await expect(dialog.getByText(/Überschreiben Sie die Wochentagszeiten/)).toHaveCount(0);
      await expect(dialog.getByLabel(DIALOG.name, { exact: true })).toBeVisible();
      await attach(page, testInfo, `holiday-dialog-no-explanation-de-${width}`);
    });
  }
});
