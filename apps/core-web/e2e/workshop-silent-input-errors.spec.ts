import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { WorkshopPOM } from './pom/WorkshopPOM';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

const ORDER_ID = 'WS-AUT-2500';
const vehicle = { make: 'Skoda', model: 'Octavia' };
const tle = deWorkshop.taskLineEditor;
const part = { id: 'li-part', type: 'PART', itemNo: 'P-100', description: 'Ölfilter', qty: 2, unitPrice: 10, catalogItemId: null };
const qtyName = tle.quantityAria.replace('{{name}}', 'Ölfilter');
const priceName = tle.unitPriceAria.replace('{{name}}', 'Ölfilter');
const viewports = [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
];

for (const viewport of viewports) {
  test.describe(`AUT-2500 silent input errors (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    async function setup(page: Page) {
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

    async function attachInView(
      page: Page,
      testInfo: TestInfo,
      name: string,
      target: Locator,
    ) {
      await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
      await expect(target).toBeInViewport();
      await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
      await expect(target).toBeInViewport();
      await testInfo.attach(`${name}-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    }

    test(`WHEN the task title is empty THEN the reason shows under the disabled button at ${viewport.name}px`, async ({ page }, testInfo) => {
      await setup(page);
      const addTask = page.getByRole('button', { name: deWorkshop.taskList.addTask, exact: true });
      const titleInput = page.getByPlaceholder(deWorkshop.taskList.newTaskPlaceholder);
      await expect(addTask).toBeDisabled();
      await expect(page.getByText(deWorkshop.taskList.addTaskNeedsTitle)).toBeVisible();
      await expect(titleInput).toHaveAttribute('aria-required', 'true');
      await attachInView(page, testInfo, 'aut-2500-empty-task-reason-de', titleInput);

      await titleInput.fill('Bremsen prüfen');
      await expect(addTask).toBeEnabled();
      await expect(page.getByText(deWorkshop.taskList.addTaskNeedsTitle)).toHaveCount(0);
    });

    for (const [slug, value] of [['zero', '0'], ['abc', 'abc'], ['minus3', '-3']] as const) {
      test(`WHEN quantity ${value} is entered THEN the field error shows, the value stays and nothing is saved at ${viewport.name}px`, async ({ page }, testInfo) => {
        const { workshop, saves } = await setup(page);
        await workshop.openTask('General Inspection');
        const qty = page.getByRole('textbox', { name: qtyName });
        await qty.fill(value);
        await qty.press('Tab');
        await expect(qty).toHaveValue(value);
        await expect(qty).toHaveAttribute('aria-invalid', 'true');
        const error = page.getByRole('alert').filter({ hasText: value === 'abc' ? tle.error.notANumber : tle.error.qtyPositive });
        await expect(error).toBeVisible();
        expect(saves).toHaveLength(0);
        await attachInView(page, testInfo, `aut-2500-qty-${slug}-error-de`, error);
      });
    }

    test(`WHEN an invalid quantity is corrected THEN the error is gone and the value is saved at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const qty = page.getByRole('textbox', { name: qtyName });
      await qty.fill('-3');
      await qty.press('Tab');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toBeVisible();

      await qty.fill('2,5');
      await qty.press('Tab');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toHaveCount(0);
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual([expect.objectContaining({ itemNo: 'P-100', qty: 2.5 })]);
      await expect(qty).toHaveValue('2,5');
      await expect(qty).not.toHaveAttribute('aria-invalid', 'true');
      await attachInView(page, testInfo, 'aut-2500-qty-corrected-saved-de', qty);
    });

    test(`WHEN 0,5 is entered in the row and the quick-entry quantity THEN it is 0.5, shown with a comma, never an error at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const qty = page.getByRole('textbox', { name: qtyName });
      await qty.fill('0,5');
      await qty.press('Tab');
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual([expect.objectContaining({ itemNo: 'P-100', qty: 0.5 })]);
      await expect(qty).toHaveValue('0,5');
      await expect(qty).not.toHaveAttribute('aria-invalid', 'true');
      await attachInView(page, testInfo, 'aut-2500-qty-half-row-de', qty);

      await page.getByPlaceholder(tle.searchPlaceholder).fill('brems');
      await page.getByRole('option', { name: /SP-1/ }).click();
      const newQty = page.getByRole('textbox', { name: tle.newQtyAria });
      await newQty.fill('0,5');
      await expect(newQty).not.toHaveAttribute('aria-invalid', 'true');
      await page.getByRole('button', { name: tle.add }).click();
      await expect.poll(() => saves.length).toBe(2);
      expect(saves[1]).toEqual(expect.arrayContaining([expect.objectContaining({ itemNo: 'SP-1', qty: 0.5 })]));
      await attachInView(page, testInfo, 'aut-2500-qty-half-quick-de', page.getByRole('textbox', { name: tle.quantityAria.replace('{{name}}', 'Bosch · Bremsscheibe') }));
    });

    test(`WHEN the price has too many decimals THEN a field error shows and the input stays at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const price = page.getByRole('textbox', { name: priceName });
      await price.fill('12,345');
      await price.press('Tab');
      await expect(price).toHaveValue('12,345');
      const error = page.getByRole('alert').filter({ hasText: tle.error.tooManyDecimals });
      await expect(error).toBeVisible();
      expect(saves).toHaveLength(0);
      await attachInView(page, testInfo, 'aut-2500-price-decimals-error-de', error);
    });

    test(`WHEN the price 95,50 is entered and Enter pressed THEN it is saved at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop, saves } = await setup(page);
      await workshop.openTask('General Inspection');
      const price = page.getByRole('textbox', { name: priceName });
      await price.fill('95,50');
      await price.press('Enter');
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual([expect.objectContaining({ itemNo: 'P-100', unitPrice: 95.5 })]);
      await expect(price).toHaveValue('95,50');
      await attachInView(page, testInfo, 'aut-2500-price-saved-de', price);
    });

    test(`WHEN the line table is shown THEN every input and the remove button have a row-related name at ${viewport.name}px`, async ({ page }, testInfo) => {
      const { workshop } = await setup(page);
      await workshop.openTask('General Inspection');
      const names = await page.locator('[data-workshop-task-editor] input, [data-workshop-task-editor] textarea').evaluateAll((els) =>
        els.map((el) => el.getAttribute('aria-label') ?? el.getAttribute('aria-labelledby') ?? ''),
      );
      expect(names.length).toBeGreaterThan(0);
      names.forEach((name) => expect(name).not.toBe(''));
      await expect(page.getByRole('textbox', { name: qtyName })).toBeVisible();
      await expect(page.getByRole('textbox', { name: priceName })).toBeVisible();
      await expect(page.getByRole('button', { name: tle.deleteLineAria.replace('{{name}}', 'Ölfilter') })).toBeVisible();
      await attachInView(page, testInfo, 'aut-2500-line-table-names-de', page.getByRole('textbox', { name: qtyName }));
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
      await attachInView(page, testInfo, 'aut-2500-position-not-added-de', page.getByText(tle.notAddedYet));

      const newQty = page.getByRole('textbox', { name: tle.newQtyAria });
      await newQty.fill('-3');
      await addButton.click();
      await expect(newQty).toHaveValue('-3');
      await expect(page.getByRole('alert').filter({ hasText: tle.error.qtyPositive })).toBeVisible();
      expect(saves).toHaveLength(0);
      await attachInView(page, testInfo, 'aut-2500-new-qty-minus3-error-de', page.getByRole('alert').filter({ hasText: tle.error.qtyPositive }));
    });
  });
}
