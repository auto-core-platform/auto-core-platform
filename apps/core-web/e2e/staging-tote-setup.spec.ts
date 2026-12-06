import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_WORKSHOP } from './helpers/de-workshop';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import {
  createMockListResponse,
  createMockStorageLocation,
  createMockWorkshopOrder,
} from './utils/mock-factories';

const PICK = DE_WORKSHOP.pick;
const LOC = deSettings.storageLocations;

function collectProblems(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

test.describe('Staging totes: setup and empty state (mocked)', () => {
  test('creates a series of staging totes in settings at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems = collectProblems(page);
    const created: Array<Record<string, unknown>> = [];

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        created.push(body);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: `loc-${created.length}`, ...body }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    await page.goto('/settings/locations');
    await page.getByLabel(LOC.form.name).fill('Behälter');
    await page.getByLabel(LOC.form.code).fill('TOTE');
    await page.getByRole('combobox', { name: LOC.form.type }).click();
    await page.getByRole('option', { name: LOC.types.staging_tote }).click();
    await page.getByLabel(LOC.series.toggle).check();
    await page.getByLabel(LOC.series.to).fill('3');
    await testInfo.attach('tote-series-form-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByRole('button', { name: LOC.series.submit }).click();

    await expect(page.locator('[data-sonner-toast]', { hasText: '3 Behälter angelegt' })).toBeVisible();
    expect(created.map((entry) => entry.code)).toEqual(['TOTE-001', 'TOTE-002', 'TOTE-003']);
    expect(created.every((entry) => entry.type === 'staging_tote')).toBe(true);
    expect(problems).toEqual([]);
    await testInfo.attach('tote-series-created-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('explains the empty tote picker and links to the location settings at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems = collectProblems(page);
    const order = createMockWorkshopOrder({
      id: 'ws-tote',
      order_number: 'WO-2026-0003',
      status: 'INTAKE',
      tasks: [
        {
          id: 'task-1',
          title: 'Oil Service',
          done: false,
          status: 'NOT_STARTED',
          mechanicNotes: '',
          lineItems: [
            {
              id: 'line-1',
              type: 'PART',
              catalogItemId: 'catalog-oil-filter',
              itemNo: '06J-115-403-Q',
              description: 'Oil Filter',
              qty: 2,
              unitPrice: 19.9,
            },
          ],
        },
      ],
    });

    await page.route(/.*\/api\/workshop\/orders\/ws-tote\/pick-availability(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ lines: [{ workshopTaskLineItemId: 'line-1', remaining: '2', shortage: '0' }] }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([order])),
      });
    });
    await page.route(/.*\/api\/workshop\/orders\/ws-tote(\?.*)?$/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          createMockStorageLocation({ id: 'loc-bin-001', code: 'BIN-001', name: 'Bin 001', type: 'bin' }),
        ]),
      });
    });

    await page.goto('/workshop/pick-list');
    await page.getByText(order.order_number).first().click();
    await page.getByRole('dialog', { name: PICK.drawer.title }).locator('[role="combobox"]').click();

    await expect(page.getByText(PICK.drawer.noTote)).toBeVisible();
    await expect(page.getByText(PICK.drawer.noToteHint)).toBeVisible();
    const link = page.getByRole('link', { name: PICK.drawer.createTote });
    await expect(link).toHaveAttribute('href', '/settings/locations');
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(problems).toEqual([]);
    await testInfo.attach('pick-drawer-no-tote-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
