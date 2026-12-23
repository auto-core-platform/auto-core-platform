import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { WorkshopPOM } from './pom/WorkshopPOM';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

/** AUT-4052: "1.200" means twelve hundred in quantity, price and hours of a task line. */
const ORDER_ID = 'WS-AUT-4052';
const vehicle = { make: 'Skoda', model: 'Octavia' };
const tle = deWorkshop.taskLineEditor;
const part = { id: 'li-part', type: 'PART', itemNo: 'P-100', description: 'Ölfilter', qty: 2, unitPrice: 10, catalogItemId: null };
const labor = { id: 'li-labor', type: 'LABOR', itemNo: 'AW-1', description: 'Ölwechsel', qty: 1, unitPrice: 90, standardAw: 1, actualHours: 1 };
const qtyName = tle.quantityAria.replace('{{name}}', part.description);
const priceName = tle.unitPriceAria.replace('{{name}}', part.description);

async function openLines(page: Page) {
  const workshop = new WorkshopPOM(page);
  let lineItems: unknown[] = [part, labor];
  const saves: Array<Array<Record<string, unknown>>> = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Unmocked page-load endpoints answer 502 (no backend); every other console error and failed line save counts.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('502')) errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().includes('/line-items') && !response.ok()) errors.push(`${response.status()} ${response.url()}`);
  });
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (r) => r.fulfill(json({ mechanics: [], bays: [] })));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (r) =>
    r.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems))),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
    saves.push(body.items);
    lineItems = body.items;
    await route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems)));
  });
  await workshop.gotoOrder(ORDER_ID);
  await workshop.openTask('General Inspection');
  return { saves, errors };
}

async function attach(page: Page, testInfo: TestInfo, name: string, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await expect(target).toBeInViewport();
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

for (const width of [375, 1280]) {
  test.describe(`AUT-4052 thousands dot at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    const fields = [
      { slug: 'qty', label: qtyName, itemNo: part.itemNo, key: 'qty', shown: '1200' },
      { slug: 'price', label: priceName, itemNo: part.itemNo, key: 'unitPrice', shown: '1200,00' },
      { slug: 'hours', label: tle.actualHoursAria, itemNo: labor.itemNo, key: 'actualHours', shown: '1200' },
    ];
    for (const field of fields) {
      test(`WHEN 1.200 is typed into ${field.slug} THEN 1200 is saved (de ${width})`, async ({ page }, testInfo) => {
        const { saves, errors } = await openLines(page);
        const input = page.getByRole('textbox', { name: field.label });
        await input.fill('1.200');
        await input.press('Enter');
        await expect.poll(() => saves.length).toBe(1);
        expect(saves[0]).toEqual(expect.arrayContaining([expect.objectContaining({ itemNo: field.itemNo, [field.key]: 1200 })]));
        await expect(input).toHaveValue(field.shown);
        await expect(input).not.toHaveAttribute('aria-invalid', 'true');
        expect(errors).toEqual([]);
        await attach(page, testInfo, `aut-4052-${field.slug}-1200-de-${width}`, input);
      });
    }

    test(`WHEN 1234.500 is typed THEN the field shows an error and nothing is saved (de ${width})`, async ({ page }, testInfo) => {
      const { saves, errors } = await openLines(page);
      const input = page.getByRole('textbox', { name: qtyName });
      await input.fill('1234.500');
      await input.press('Tab');
      const alert = page.getByRole('alert').filter({ hasText: tle.error.notANumber });
      await expect(alert).toBeVisible();
      await expect(input).toHaveValue('1234.500');
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(saves).toEqual([]);
      expect(errors).toEqual([]);
      await attach(page, testInfo, `aut-4052-qty-unclear-error-de-${width}`, alert);
    });
  });
}
