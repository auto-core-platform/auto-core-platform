import { expect, test } from "@playwright/test";
import { WorkshopPOM } from "./pom/WorkshopPOM";

/** AUT-2707: the expanded task's action row wraps; the order detail never scrolls sideways at 375/390px. */
for (const width of [375, 390, 1280] as const) {
  test.describe(`Order detail with an expanded task (${width}px, AUT-2707)`, () => {
    test.use({ viewport: { width, height: 812 } });

    test("WHEN the order detail is opened with an expanded task THEN the page does not scroll horizontally and both actions are reachable by keyboard", async ({
      page,
    }, testInfo) => {
      const workshop = new WorkshopPOM(page);
      await workshop.mockOrderDetails("WS-OVERFLOW-001", {
        make: "Skoda",
        model: "Octavia",
      });
      await workshop.gotoOrder("WS-OVERFLOW-001");
      await page
        .locator('[data-workshop-task-row="true"]')
        .filter({ hasText: "General Inspection" })
        .first()
        .click();

      const fitment = page.getByTestId("open-fitment-search-button").first();
      await expect(fitment).toBeVisible();
      const del = page.getByRole("button", { name: "Aufgabe löschen" }).first();
      await expect(del).toBeVisible();

      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.inner);

      for (const button of [fitment, del]) {
        const box = await button.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        if (width < 768) expect(box!.height).toBeGreaterThanOrEqual(44);
      }

      await fitment.focus();
      await expect(fitment).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(del).toBeFocused();

      await testInfo.attach(`order-detail-task-actions-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
