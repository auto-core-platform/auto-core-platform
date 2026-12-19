import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { WorkshopPOM } from './pom/WorkshopPOM';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/** AUT-2495: a line value above the column cap is explained at the field, kept in the field and never sent. */
const ORDER_ID = 'WS-AUT-2495';
const vehicle = { make: 'Skoda', model: 'Octavia' };
const part = {
  id: 'li-part',
  type: 'PART',
  itemNo: 'PAD-1',
  description: 'Synthetic brake pad',
  // Small quantity: the maximum unit price times 2 would pass the document total cap (ESTIMATE_TOTAL_TOO_LARGE).
  qty: 0.001,
  unitPrice: 74,
};
const MAX_PRICE = '99999999.99';

for (const width of [375, 1280]) {
  test.describe(`Line item caps at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`WHEN the order total would pass the cap THEN the field explains it, keeps the typed price and the totals stay on the saved lines (de ${width})`, async ({ page }, testInfo) => {
      const workshop = new WorkshopPOM(page);
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
        route.fulfill(json({ mechanics: [], bays: [] })),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
        route.fulfill(json([])),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
        route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, [{ ...part, qty: 2 }]))),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`),
        (route) =>
          route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 422, code: 'ESTIMATE_TOTAL_TOO_LARGE', message: 'Total too large' }),
          }),
      );

      await workshop.gotoOrder(ORDER_ID);
      await workshop.openTask('General Inspection');
      const price = page.getByLabel(`Einzelpreis für Position ${part.description}`);
      await price.fill('9999999.99');
      await price.blur();

      // The server reason shows at the field next to what was typed; the saved lines (2 x 74) stay in the totals.
      const alert = page.getByRole('alert').filter({ hasText: 'Die Summe der Positionen ist zu hoch (max. 9.999.999,99)' });
      await expect(alert).toBeVisible();
      await expect(price).toHaveValue('9999999,99');
      await expect(page.getByText('€ 148,00').first()).toBeVisible();
      await expect(page.getByText(deWorkshop.taskLineItems.toast.updateFailed)).toHaveCount(0);
      await alert.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await testInfo.attach(`aut-2495-sum-too-high-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN the price is 99999999999 THEN the field shows the limit and keeps the value; the maximum saves (de ${width})`, async ({ page }, testInfo) => {
      const workshop = new WorkshopPOM(page);
      let lineItems: unknown[] = [part];
      const patches: Array<{ items: Array<Record<string, unknown>> }> = [];
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
        route.fulfill(json({ mechanics: [], bays: [] })),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
        route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems))),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`),
        async (route) => {
          const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
          patches.push(body);
          lineItems = body.items.map((item) => ({ ...item, id: 'li-part' }));
          await route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems)));
        },
      );

      await workshop.gotoOrder(ORDER_ID);
      await workshop.openTask('General Inspection');

      const price = page.getByLabel(`Einzelpreis für Position ${part.description}`);
      await price.fill('99999999999');
      await price.blur();

      const alert = page.getByRole('alert').filter({ hasText: 'Preis zu hoch (max. 99.999.999,99)' });
      await expect(alert).toBeVisible();
      await expect(price).toHaveValue('99999999999');
      await expect(price).toHaveAttribute('aria-invalid', 'true');
      // Anti-criterion: nothing is sent, so the value cannot jump back to the old 74.
      expect(patches).toEqual([]);
      await expect(page.getByText(deWorkshop.taskLineItems.toast.updateFailed)).toHaveCount(0);
      // Centre the edited row so neither the table header nor the sticky total bar hides it.
      await price.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
      await testInfo.attach(`aut-2495-price-too-high-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await price.fill(MAX_PRICE);
      await price.blur();
      await expect(page.getByRole('alert').filter({ hasText: 'Preis zu hoch' })).toHaveCount(0);
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0].items).toEqual([expect.objectContaining({ unitPrice: Number(MAX_PRICE) })]);
      await price.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
      // On a phone the price cell (label and field) must not run over the quantity field.
      const qtyBox = await page.getByLabel(`Menge für Position ${part.description}`).boundingBox();
      const priceCellBox = await price.locator('xpath=ancestor::td[1]').boundingBox();
      expect(qtyBox).not.toBeNull();
      expect(priceCellBox).not.toBeNull();
      const overlaps =
        qtyBox!.x < priceCellBox!.x + priceCellBox!.width &&
        priceCellBox!.x < qtyBox!.x + qtyBox!.width &&
        qtyBox!.y < priceCellBox!.y + priceCellBox!.height &&
        priceCellBox!.y < qtyBox!.y + qtyBox!.height;
      expect(overlaps, JSON.stringify({ width, qtyBox, priceCellBox })).toBe(false);
      // The largest price must fit the field without clipping the digits.
      expect(await price.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await testInfo.attach(`aut-2495-price-max-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
