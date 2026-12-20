import { test, expect } from "@playwright/test";
import { mockAccountingReadinessPage } from "./utils/accounting-readiness-mock";

const READINESS_URL = "/finance/accounting-export-readiness";

const DOCUMENTS = [
  { id: "inv-ok", number: "RE-2026-0079", date: "2026-12-02" },
  {
    id: "inv-neg",
    number: "RE-2026-0080",
    date: "2026-12-03",
    status: "BLOCKED" as const,
    blockerCode: "EXPORT_AMOUNT_UNWRITABLE",
  },
];

async function expectBlockedRow(page: import("@playwright/test").Page) {
  const row = page.getByRole("row", { name: /RE-2026-0080/ });
  await expect(row.getByText("Betrag nicht exportierbar")).toBeVisible();
  await row.getByText("Was tun?").click();
  await expect(
    row.getByText("Negative Position: in diesem Profil manuell buchen."),
  ).toBeVisible();
  await expect(row.getByRole("link", { name: "Beleg öffnen" })).toBeVisible();
}

test.describe("Accounting export readiness: unwritable amount (AUT-2942)", () => {
  test("WHEN a document has a line the profile cannot write THEN the preview blocks it with its number", async ({
    page,
  }, testInfo) => {
    const { consoleErrors, failedResponses } =
      await mockAccountingReadinessPage(page, DOCUMENTS, {
        session: { role: "ADMIN" as const },
        summary: {
          reasons: [{ code: "EXPORT_AMOUNT_UNWRITABLE", documentCount: 1 }],
        },
      });
    await page.goto(READINESS_URL);
    await page.waitForLoadState("networkidle");
    await expectBlockedRow(page);
    await testInfo.attach("amount-unwritable-blocked-de-desktop", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    expect(failedResponses, "failed API responses").toEqual([]);
    expect(consoleErrors, "console errors").toEqual([]);
  });

  test.describe("phone", () => {
    test.use({ viewport: { width: 375, height: 900 }, hasTouch: true });

    test("WHEN opened at 375px THEN the blocked document shows reason and next step", async ({
      page,
    }, testInfo) => {
      await mockAccountingReadinessPage(page, DOCUMENTS, {
        session: { role: "ADMIN" as const },
        summary: {
          reasons: [{ code: "EXPORT_AMOUNT_UNWRITABLE", documentCount: 1 }],
        },
      });
      await page.goto(READINESS_URL);
      await page.waitForLoadState("networkidle");
      const card = page
        .getByText("RE-2026-0080")
        .locator(
          'xpath=ancestor::*[.//a[normalize-space()="Beleg öffnen"]][1]',
        );
      await expect(card.getByText("Betrag nicht exportierbar")).toBeVisible();
      await card.getByText("Was tun?").tap();
      await expect(
        card.getByText("Negative Position: in diesem Profil manuell buchen."),
      ).toBeVisible();
      const link = card.getByRole("link", { name: "Beleg öffnen" });
      await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
        44,
      );
      await testInfo.attach("amount-unwritable-blocked-de-375", {
        body: await card.screenshot(),
        contentType: "image/png",
      });
    });
  });
});
