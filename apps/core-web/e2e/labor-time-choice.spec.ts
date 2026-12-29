import { test, expect, type Page } from '@playwright/test';
import { WorkshopPOM } from './pom/WorkshopPOM';
import { AutoCorePage } from './pom/AutoCorePage';
import { openLineDetails } from './utils/workshop-order-page';
import { revealSettled } from './utils/reveal';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

const WORKSHOP_ORDER_ID = 'WS-LABOR-CHOICE-001';
const LABOR_ID = '7a2d2f1e-4a6b-4d2f-8e74-6b4d2f1e4a6b';
const tle = deWorkshop.taskLineEditor;
const vehicle = { make: 'Volkswagen', model: 'Golf VII' };

const fitment = (id: string, hours: number, engineCode: string | null, yearFrom = 2012, yearTo = 2019) => ({
  fitmentId: id,
  standardAw: hours * 10,
  standardHours: hours,
  make: 'Volkswagen',
  model: 'Golf VII',
  yearFrom,
  yearTo,
  engineCode,
});
const general = {
  fitmentId: null,
  standardAw: 10,
  standardHours: 1,
  make: null,
  model: null,
  yearFrom: null,
  yearTo: null,
  engineCode: null,
};

const ambiguous = [
  {
    key: 'several-times',
    ambiguityReason: 'SEVERAL_TIMES',
    candidates: [fitment('fit-a', 1.5, 'CJSA', 2012, 2016), fitment('fit-b', 2, 'CJSA', 2014, 2019)],
    pick: /2,00 Std\./,
    hours: 2,
    fitmentId: 'fit-b',
  },
  {
    key: 'engine-missing',
    ambiguityReason: 'ENGINE_CODE_MISSING',
    candidates: [general, fitment('fit-a', 1.8, 'CJSA')],
    pick: /CJSA/,
    hours: 1.8,
    fitmentId: 'fit-a',
  },
] as const;

/** Order, search and resolve mocks for one labor operation; returns the saved PATCH items. */
async function mockLabor(page: Page, time: Record<string, unknown>) {
  const workshop = new WorkshopPOM(page);
  const savedLineItems: unknown[] = [];
  const patched: Array<Record<string, unknown>> = [];
  await workshop.mockOrderDetails(WORKSHOP_ORDER_ID, vehicle, savedLineItems);
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/tasks/TASK-1/line-items`),
    async (route) => {
      const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
      patched.splice(0, patched.length, ...body.items);
      savedLineItems.splice(0, savedLineItems.length, ...body.items.map((item, i) => ({ ...item, id: `li-${i}` })));
      await route.fulfill({ json: workshop.orderPayload(WORKSHOP_ORDER_ID, vehicle, savedLineItems) });
    },
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) =>
    route.fulfill({
      json: {
        labor: [
          {
            id: LABOR_ID,
            code: 'BRK-001',
            description: 'Brake pad replacement',
            hourlyRate: 100,
            categoryName: null,
            ...time,
          },
        ],
        parts: [],
        meta: { laborCount: 1, partCount: 0, limit: 20 },
      },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}/resolved`), (route) =>
    route.fulfill({ json: { hourlyRate: 100, rateSource: 'OPERATION', ...time } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/labor/operations/${LABOR_ID}`), (route) =>
    route.fulfill({ json: { id: LABOR_ID, internalCost: 40 } }),
  );
  await workshop.gotoOrder(WORKSHOP_ORDER_ID);
  await workshop.openTask('General Inspection');
  await workshop.searchCatalog('brake');
  return patched;
}

for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Labor time choice (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const scenario of ambiguous) {
      test(`${scenario.key}: no time until the user chooses one`, async ({ page }, testInfo) => {
        const patched = await mockLabor(page, {
          standardAw: null,
          standardHours: null,
          timeSource: 'AMBIGUOUS',
          ambiguityReason: scenario.ambiguityReason,
          candidates: scenario.candidates,
        });
        const option = page.getByRole('option', { name: /BRK-001/ });
        await expect(option).toContainText(tle.timeChoice.several);
        await option.click();

        const choice = page.getByTestId('labor-time-choice');
        await expect(choice).toContainText(tle.timeChoice.title[scenario.ambiguityReason]);
        await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
        await expect(page.getByPlaceholder(tle.qtyPlaceholder)).toHaveValue('');
        await expect(page.getByText(tle.addNeedsTime)).toBeVisible();
        for (const label of await choice.locator('label').all()) {
          expect((await label.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
        await choice.scrollIntoViewIfNeeded();
        await testInfo.attach(`labor-time-choice-${scenario.key}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });

        await choice.getByRole('radio', { name: scenario.pick }).check();
        await page.getByRole('button', { name: tle.add }).click();

        // The details of the line name where its time comes from.
        await openLineDetails(page, 'Brake pad replacement');
        const badge = page.getByText(tle.timeSource.CHOSEN);
        await expect(badge).toBeVisible();
        expect(patched).toEqual([
          expect.objectContaining({
            qty: scenario.hours,
            standardAw: scenario.hours,
            standardTimeSource: 'CHOSEN',
            standardTimeFitmentId: scenario.fitmentId,
          }),
        ]);
        await revealSettled(badge);
        await testInfo.attach(`labor-time-chosen-${scenario.key}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    }

    for (const sure of [
      { key: 'vehicle', timeSource: 'FITMENT', hours: 1.5, source: 'VEHICLE' },
      { key: 'general', timeSource: 'OPERATION', hours: 1, source: 'GENERAL' },
    ] as const) {
      test(`${sure.key} time: taken without a choice and named on the line`, async ({ page }, testInfo) => {
        const patched = await mockLabor(page, {
          standardAw: sure.hours * 10,
          standardHours: sure.hours,
          timeSource: sure.timeSource,
        });
        await page.getByRole('option', { name: /BRK-001/ }).click();
        await expect(page.getByPlaceholder(tle.qtyPlaceholder)).toHaveValue(String(sure.hours).replace('.', ','));
        await expect(page.getByTestId('labor-time-choice')).toHaveCount(0);
        await page.getByRole('button', { name: tle.add }).click();

        await openLineDetails(page, 'Brake pad replacement');
        const badge = page.getByText(tle.timeSource[sure.source]);
        await expect(badge).toBeVisible();
        expect(patched).toEqual([expect.objectContaining({ standardTimeSource: sure.source })]);
        await revealSettled(badge);
        await testInfo.attach(`labor-time-source-${sure.key}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    }
  });
}
