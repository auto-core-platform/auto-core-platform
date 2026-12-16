import { test, expect, type Locator, type Page } from '@playwright/test';
import { WorkshopPOM } from './pom/WorkshopPOM';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';

const ORDER_ID = 'WS-CANCELLED-LINE-001';
const LINE_ROUTE = `/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`;
const LIVE_ID = '8c1f6c8e-0000-4000-8000-000000000001';
const CANCELLED_ID = '8c1f6c8e-0000-4000-8000-000000000002';
const vehicle = { make: 'Audi', model: 'A4 B9' };

/** Scrolls the row to the middle of the viewport, away from the sticky footer, and checks nothing covers it. */
async function showRowClear(page: Page, row: Locator) {
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect
    .poll(() =>
      row.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return !!top && el.contains(top);
      }),
    )
    .toBe(true);
}

const line = (id: string, itemNo: string, qty: number, partExecutionStatus: string) => ({
  id, type: 'PART', itemNo, description: `Teil ${itemNo}`, qty, unitPrice: 10, partExecutionStatus,
});

for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Cancelled line (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test(`hides the cancelled line and saves another line change at ${viewport.name}px`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const workshop = new WorkshopPOM(page);
      const lines = [line(LIVE_ID, 'LIVE-1', 1, 'REQUESTED'), line(CANCELLED_ID, 'GONE-1', 0, 'CANCELLED')];
      await workshop.mockOrderDetails(ORDER_ID, vehicle, lines);
      let sent: Array<Record<string, unknown>> = [];
      await page.route(AutoCorePage.apiRouteMatcher(LINE_ROUTE), async (route) => {
        sent = (route.request().postDataJSON() as { items: Array<Record<string, unknown>> }).items;
        lines[0] = { ...lines[0], qty: 3 };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(workshop.orderPayload(ORDER_ID, vehicle, lines)),
        });
      });

      await workshop.gotoOrder(ORDER_ID);
      await workshop.openTask('General Inspection');
      await expect(page.getByText('LIVE-1').first()).toBeVisible();
      await expect(page.getByText('GONE-1')).toHaveCount(0);
      const table = page.locator('table').filter({ hasText: 'LIVE-1' }).first();
      await expect(page.getByRole('button', { name: /1 Teil ·/ })).toBeVisible();
      await showRowClear(page, table.getByRole('row', { name: /LIVE-1/ }));
      await testInfo.attach(`cancelled-line-hidden-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const qty = page.getByRole('textbox', { name: 'Menge für Position Teil LIVE-1' });
      await qty.fill('3');
      await qty.press('Enter');
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0]).toEqual(expect.objectContaining({ id: LIVE_ID, qty: 3 }));
      expect(sent.some((item) => item.id === CANCELLED_ID)).toBe(false);
      await expect(page.getByRole('textbox', { name: 'Menge für Position Teil LIVE-1' })).toHaveValue('3');
      await showRowClear(page, table.getByRole('row', { name: /LIVE-1/ }));
      await testInfo.attach(`cancelled-line-qty-saved-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors.filter((entry) => entry.startsWith('pageerror') || /line-items/.test(entry))).toEqual([]);
    });

    test(`shows a rejected line change in German at ${viewport.name}px`, async ({ page }, testInfo) => {
      const workshop = new WorkshopPOM(page);
      await workshop.mockOrderDetails(ORDER_ID, vehicle, [line(LIVE_ID, 'LIVE-1', 1, 'REQUESTED')]);
      await page.route(AutoCorePage.apiRouteMatcher(LINE_ROUTE), async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: ['items.1.qty must not be less than 0.001'] }),
        });
      });
      await workshop.gotoOrder(ORDER_ID);
      await workshop.openTask('General Inspection');
      const qty = page.getByRole('textbox', { name: 'Menge für Position Teil LIVE-1' });
      await qty.fill('3');
      await qty.press('Enter');
      const reason = page.getByRole('alert').filter({ hasText: 'Ungültige Positionen. Mengen prüfen und erneut versuchen.' });
      await expect(reason.first()).toBeVisible();
      await expect(qty).toHaveAttribute('aria-invalid', 'true');
      const table = page.locator('table').filter({ hasText: 'LIVE-1' }).first();
      await showRowClear(page, table.getByRole('row', { name: /LIVE-1/ }));
      await qty.evaluate((el) => el.closest('td')?.scrollIntoView({ block: 'center', inline: 'center' }));
      await expect(reason.first()).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`line-change-rejected-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
