import { test, expect } from '@playwright/test';
import { WorkshopPOM } from './pom/WorkshopPOM';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_WORKSHOP } from './helpers/de-workshop';
import { trackErrors } from './utils/track-errors';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

const WORKSHOP_ORDER_ID = 'WS-LABOR-RESOLVE-001';
const LABOR_ID = '6f1c1f0e-3f5a-4c1e-9d63-5a3c1f0e3f5a';
const tle = DE_WORKSHOP.taskLineEditor;

const viewports = [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
];

// Suggestion time (search) equals the adopted time (resolved): Audi A4 B9 has a fitment time, Golf VII keeps the standard time.
const timeScenarios = [
  { key: 'fitment', vehicle: { make: 'Audi', model: 'A4 B9' }, aw: 15, hours: 1.5, source: 'FITMENT', option: '1,50 Std.', qty: '1,5', soll: '1,50' },
  { key: 'standard', vehicle: { make: 'Volkswagen', model: 'Golf VII' }, aw: 10, hours: 1, source: 'OPERATION', option: '1,00 Std.', qty: '1', soll: '1,00' },
] as const;

for (const viewport of viewports) {
  for (const scenario of timeScenarios) {
  test.describe(`Labor line: resolved time and rate, ${scenario.key} (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test(`suggestion shows the adopted ${scenario.key} time at ${viewport.name}px`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const workshop = new WorkshopPOM(page);
      const { vehicle } = scenario;
      const savedLineItems: unknown[] = [];
      await workshop.mockOrderDetails(WORKSHOP_ORDER_ID, vehicle, savedLineItems);
      let patchedItems: Array<Record<string, unknown>> = [];
      await page.route(
        AutoCorePage.apiRouteMatcher(
          `/api/workshop/orders/${WORKSHOP_ORDER_ID}/tasks/TASK-1/line-items`,
        ),
        async (route) => {
          const body = route.request().postDataJSON() as {
            items: Array<Record<string, unknown>>;
          };
          patchedItems = body.items;
          savedLineItems.splice(
            0,
            savedLineItems.length,
            ...body.items.map((item, index) => ({
              ...item,
              id: `li-${index}`,
            })),
          );
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(workshop.orderPayload(WORKSHOP_ORDER_ID, vehicle, savedLineItems)),
          });
        },
      );

      await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            labor: [
              {
                id: LABOR_ID,
                code: 'BRK-001',
                description: 'Brake pad replacement',
                standardAw: scenario.aw, standardHours: scenario.hours, hourlyRate: 100,
                timeSource: scenario.source,
                categoryName: null,
              },
            ],
            parts: [],
            meta: { laborCount: 1, partCount: 0, limit: 20 },
          }),
        });
      });
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}/resolved`),
        async (route) => {
          expect(route.request().url()).toContain('vehicleId=VEH-1');
          expect(route.request().url()).toContain('customerId=CUST-1');
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              standardAw: scenario.aw, standardHours: scenario.hours, hourlyRate: 80,
              timeSource: scenario.source,
              rateSource: 'PRICE_GROUP',
            }),
          });
        },
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}`),
        async (route) => {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: LABOR_ID, internalCost: 40 }) });
        },
      );

      await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups'), (route) => route.fulfill({ json: { data: [] } })); // free-text labor rate (AUT-4461)
      await workshop.gotoOrder(WORKSHOP_ORDER_ID);
      await workshop.openTask('General Inspection');
      await workshop.searchCatalog('brake');
      const laborOption = page.getByRole('option', { name: /BRK-001/ });
      await expect(laborOption).toContainText(scenario.option);
      await expect(laborOption).not.toContainText(/\bAW\b/);
      await page.getByRole('combobox', { name: tle.searchPlaceholder }).evaluate((el) => {
        document.body.style.paddingBottom = '800px'; el.scrollIntoView({ block: 'start' });
      });      await testInfo.attach(`labor-line-search-${scenario.key}-de-${viewport.name}`, {
        body: await page.getByRole('listbox').filter({ has: laborOption }).first().screenshot(),
        contentType: 'image/png',
      });
      await laborOption.click();
      await expect(page.getByPlaceholder(tle.qtyPlaceholder)).toHaveValue(scenario.qty);
      await testInfo.attach(`labor-line-resolved-hint-${scenario.key}-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      const addButton = page.getByRole('button', { name: tle.add });
      await expect(addButton).toBeEnabled();
      await addButton.click();
      await expect(page.getByText('BRK-001').first()).toBeVisible();
      expect(patchedItems).toEqual([
        expect.objectContaining({
          type: 'LABOR',
          qty: scenario.hours,
          unitPrice: 80,
          standardAw: scenario.hours,
        }),
      ]);
      // Planned time beside the worked hours of the line: "/ 1,50 Std.".
      const line = page.locator('[data-line-item-id="li-0"]');
      await expect(line.getByText(deWorkshop.taskLineEditor.actualOf.replace('{{hours}}', scenario.soll), { exact: true })).toBeVisible();
      // Unmocked page-load endpoints answer 502 (no backend); every other console, page and flow network error counts.
      expect(
        errors.filter((entry) =>
          entry.startsWith('console:')
            ? !/status of 502/.test(entry)
            : entry.startsWith('pageerror') || /catalog\/search|\/api\/labor\/|line-items/.test(entry),
        ),
      ).toEqual([]);
      await testInfo.attach(`labor-line-resolved-added-${scenario.key}-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
  }
}
