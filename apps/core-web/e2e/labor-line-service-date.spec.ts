import { test, expect } from '@playwright/test';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };
import { WorkshopPOM } from './pom/WorkshopPOM';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_WORKSHOP } from './helpers/de-workshop';

/**
 * AUT-2144: the price-group rate planned for next month applies to an appointment next month,
 * while an appointment today keeps the current rate. The API mock decides by the `date` the editor sends.
 */
const LABOR_ID = '6f1c1f0e-3f5a-4c1e-9d63-5a3c1f0e3f5a';
const tle = DE_WORKSHOP.taskLineEditor;
const CURRENT_RATE = 80;
const PLANNED_RATE = 95;

const isoDay = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const now = new Date();
const plannedFrom = isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 1));
const cases = [
  { name: 'today', orderId: 'WS-LABOR-DATE-TODAY', start: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0), rate: CURRENT_RATE },
  { name: 'next-month', orderId: 'WS-LABOR-DATE-NEXT', start: new Date(now.getFullYear(), now.getMonth() + 1, 15, 9, 0), rate: PLANNED_RATE },
];

test.describe('Labor line: rate of the service date (AUT-2144)', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  for (const scenario of cases) {
    test(`WHEN the appointment is ${scenario.name} THEN the line gets ${scenario.rate} €/h`, async ({ page }, testInfo) => {
      const workshop = new WorkshopPOM(page);
      const vehicle = { make: 'Skoda', model: 'Octavia' };
      const savedLineItems: unknown[] = [];
      await workshop.mockOrderDetails(scenario.orderId, vehicle, savedLineItems, scenario.start.toISOString());
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${scenario.orderId}/tasks/TASK-1/line-items`), (route) => {
        const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
        savedLineItems.splice(0, savedLineItems.length, ...body.items.map((item, index) => ({ ...item, id: `li-${index}` })));
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(workshop.orderPayload(scenario.orderId, vehicle, savedLineItems, scenario.start.toISOString())),
        });
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            labor: [{ id: LABOR_ID, code: 'BRK-001', description: 'Brake pad replacement', standardAw: 1, standardHours: 1, hourlyRate: 100, categoryName: null }],
            parts: [],
            meta: { laborCount: 1, partCount: 0, limit: 20 },
          }),
        }),
      );
      let sentDate: string | null = null;
      await page.route(AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}/resolved`), (route) => {
        sentDate = new URL(route.request().url()).searchParams.get('date');
        const hourlyRate = sentDate !== null && sentDate >= plannedFrom ? PLANNED_RATE : CURRENT_RATE;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ standardAw: 1, standardHours: 1, hourlyRate, timeSource: 'OPERATION', rateSource: 'PRICE_GROUP' }),
        });
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: LABOR_ID, internalCost: 40 }) }),
      );

      await workshop.gotoOrder(scenario.orderId);
      await workshop.openTask('General Inspection');
      await workshop.searchCatalog('brake');
      await page.getByRole('option', { name: /BRK-001/ }).click();

      await expect(page.getByText(tle.resolvedHint.priceGroup)).toBeVisible();
      expect(sentDate).toBe(isoDay(scenario.start));
      await page.getByRole('button', { name: tle.add }).click();
      await expect(page.getByLabel(deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', 'Brake pad replacement'))).toHaveValue(scenario.rate.toFixed(2).replace('.', ','));
      await testInfo.attach(`labor-line-service-date-${scenario.name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
