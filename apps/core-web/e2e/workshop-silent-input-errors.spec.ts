import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { WorkshopPOM } from './pom/WorkshopPOM';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

const ORDER_ID = 'WS-AUT-2500';
const vehicle = { make: 'Skoda', model: 'Octavia' };
const tle = deWorkshop.taskLineEditor;
const part = { id: 'li-part', type: 'PART', itemNo: 'P-100', description: 'Ölfilter', qty: 2, unitPrice: 10, catalogItemId: null };
const viewports = [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
];

for (const viewport of viewports) {
  test.describe(`AUT-2500 silent input errors (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    async function setup(page: import('@playwright/test').Page) {
      const workshop = new WorkshopPOM(page);
      let lineItems: unknown[] = [part];
      const saves: Array<Array<Record<string, unknown>>> = [];
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (r) => r.fulfill(json({ mechanics: [], bays: [] })));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (r) =>
        r.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems))),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
        const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
        saves.push(body.items);
        lineItems = body.items.map((item, index) => ({ ...item, id: `li-${index}` }));
        await route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems)));
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (r) =>
        r.fulfill(
          json({
            labor: [],
            parts: [{ id: 'cp-1', catalogItemId: null, supplierPartNumber: 'SP-1', oemNumber: null, brand: 'Bosch', description: 'Bremsscheibe', retailPrice: 40, quantityOnHand: 3 }],
            meta: { laborCount: 0, partCount: 1, limit: 20 },
          }),
        ),
      );
      await workshop.gotoOrder(ORDER_ID);
      return { workshop, saves };
    }

    test(`WHEN the task title is empty THEN the reason shows under the disabled button at ${viewport.name}px`, async ({ page }, testInfo) => {
      await setup(page);
      const addTask = page.getByRole('button', { name: deWorkshop.taskList.addTask, exact: true });
      await expect(addTask).toBeDisabled();
      await expect(page.getByText(deWorkshop.taskList.addTaskNeedsTitle)).toBeVisible();
      await expect(page.getByPlaceholder(deWorkshop.taskList.newTaskPlaceholder)).toHaveAttribute('aria-required', 'true');
      await testInfo.attach(`aut-2500-empty-task-reason-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByPlaceholder(deWorkshop.taskList.newTaskPlaceholder).fill('Bremsen prüfen');
      await expect(addTask).toBeEnabled();
      await expect(page.getByText(deWorkshop.taskList.addTaskNeedsTitle)).toHaveCount(0);
    });

    test(`WHEN quantity -3 is entered THEN the field error shows, -3 stays and nothing is saved at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const qty = page.getByRole('textbox', { name: tle.quantityAria.replace('{{itemNo}}', 'P-100') });
      await qty.fill('-3');
      await qty.press('Tab');
      await expect(qty).toHaveValue('-3');
      await expect(qty).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toBeVisible();
      expect(saves).toHaveLength(0);
      await testInfo.attach(`aut-2500-qty-minus3-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await qty.fill('2,5');
      await qty.press('Tab');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toHaveCount(0);
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual([expect.objectContaining({ itemNo: 'P-100', qty: 2.5 })]);
      await expect(qty).toHaveValue('2,5');
      await testInfo.attach(`aut-2500-qty-comma-saved-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN the price has a comma or too many decimals THEN it saves or shows a field error at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const price = page.getByRole('textbox', { name: tle.unitPriceAria.replace('{{itemNo}}', 'P-100') });
      await price.fill('12,345');
      await price.press('Tab');
      await expect(price).toHaveValue('12,345');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.tooManyDecimals })).toBeVisible();
      expect(saves).toHaveLength(0);
      await testInfo.attach(`aut-2500-price-decimals-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await price.fill('95,50');
      await price.press('Enter');
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual([expect.objectContaining({ itemNo: 'P-100', unitPrice: 95.5 })]);
    });

    test(`WHEN a position is picked THEN the next step is visible and a bad quantity is not changed at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const addButton = page.getByRole('button', { name: tle.add });
      await expect(addButton).toBeDisabled();
      await expect(page.getByText(tle.addNeedsItem)).toBeVisible();

      await page.getByPlaceholder(tle.searchPlaceholder).fill('brems');
      await page.getByRole('option', { name: /SP-1/ }).click();
      await expect(page.getByText(tle.notAddedYet)).toBeVisible();
      await expect(addButton).toBeEnabled();
      await testInfo.attach(`aut-2500-position-not-added-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      const newQty = page.getByRole('textbox', { name: tle.qtyPlaceholder, exact: true });
      await newQty.fill('-3');
      await addButton.click();
      await expect(newQty).toHaveValue('-3');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toBeVisible();
      expect(saves).toHaveLength(0);
      await testInfo.attach(`aut-2500-new-qty-minus3-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
