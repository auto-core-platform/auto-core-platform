import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { expectNoPageScroll } from './utils/phone-layout';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { trackErrors } from './utils/track-errors';

/** AUT-2146: create a labor package with searchable positions, headers, live price and a per-position error. API is mocked. */

const OPERATIONS = [
  { id: 'o1', code: 'BRK-003', description: 'Bremsscheibe vorne', standardAw: 1.5, hourlyRate: 95, categoryId: null, isActive: true },
  { id: 'o2', code: 'BRK-004', description: 'Bremsbeläge vorne', standardAw: 1, hourlyRate: 95, categoryId: null, isActive: true },
];

async function json(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockSettings(page: Page) {
  await mockCommonSettingsApi(page);
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/saved-views', []);
  await json(page, '/api/labor/price-groups', { data: [] });
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } });
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/operations'), (route) => {
    const search = new URL(route.request().url()).searchParams.get('search')?.toLowerCase() ?? '';
    const data = OPERATIONS.filter((op) => `${op.code} ${op.description}`.toLowerCase().includes(search));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data, meta: { total: data.length, page: 1, limit: 25, totalPages: 1 } }),
    });
  });
}

/** Records POST bodies; answers 201, or 422 naming position 2 when `failWith` is set. */
async function mockPackages(page: Page, failWith?: { code: string; position: string; reference: string }) {
  const posted: Array<Record<string, unknown>> = [];
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], nextCursor: null }) });
      return;
    }
    posted.push(route.request().postDataJSON() as Record<string, unknown>);
    if (failWith) {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 422, message: 'A referenced labor operation or part does not exist.', ...failWith }),
      });
      return;
    }
    await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
  });
  return posted;
}

async function openCreateDialog(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
  await page.getByTestId('labor-packages-section').getByRole('button', { name: 'Paket anlegen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Paket anlegen' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Code', { exact: true }).fill('INSP-K');
  await dialog.getByLabel('Name', { exact: true }).fill('Inspektion klein');
  return dialog;
}

test.describe('AUT-2146: create labor package', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a position is searched THEN the hit fills the code and the package price is live (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = trackErrors(page);
      await mockSettings(page);
      const posted = await mockPackages(page);
      const dialog = await openCreateDialog(page);

      const search = dialog.getByLabel('Arbeitscode');
      await search.fill('brems');
      await expect(dialog.getByRole('option')).toHaveCount(2);
      await dialog.getByRole('listbox').scrollIntoViewIfNeeded();
      await expect(dialog.getByRole('option', { name: /BRK-004/ })).toBeInViewport();
      await testInfo.attach(`aut-2146-position-search-hits-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await dialog.getByRole('option', { name: /BRK-003/ }).getByRole('button').click();
      await expect(search).toHaveValue('BRK-003');
      await dialog.getByLabel('Menge').first().fill('2');
      // No own price typed: the picked operation's hourly rate (95) is the preview fallback.
      await expect(dialog.getByTestId('package-price')).toContainText('190,00');
      await expect(dialog.getByLabel('Preis', { exact: true })).toHaveAttribute('placeholder', '95');
      if (width >= 640) await expect(dialog.getByTestId('package-item-headers')).toContainText('Menge');
      else await expect(dialog.getByTestId('package-item-row').getByText('Menge')).toBeVisible();
      await dialog.getByTestId('package-totals').scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2146-package-price-live-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      if (width === 375) await expectNoPageScroll(page);

      await dialog.getByRole('button', { name: 'Speichern' }).click();
      await expect(page.getByText('Paket gespeichert')).toBeVisible();
      expect(posted[0]).toMatchObject({ code: 'INSP-K', version: { items: [{ type: 'LABOR', laborOperationCode: 'BRK-003', quantity: 2 }] } });
      expect(errors).toEqual([]);
    });
  }

  test('WHEN a typed code has no known price THEN the preview marks it instead of showing a wrong sum', async ({ page }, testInfo) => {
    await mockSettings(page);
    await mockPackages(page);
    const dialog = await openCreateDialog(page);
    await dialog.getByLabel('Arbeitscode').fill('BRK-003');
    await expect(dialog.getByTestId('package-price-from-master')).toContainText('1 Position(en) ohne Preis');
    await dialog.getByTestId('package-totals').scrollIntoViewIfNeeded();
    await testInfo.attach('aut-2146-price-from-master-note-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN no operation matches THEN the empty state shows', async ({ page }, testInfo) => {
    await mockSettings(page);
    await mockPackages(page);
    const dialog = await openCreateDialog(page);
    await dialog.getByLabel('Arbeitscode').fill('zzz');
    await expect(dialog.getByTestId('package-operation-empty')).toHaveText('Kein Arbeitswert gefunden');
    await testInfo.attach('aut-2146-position-search-empty-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the API rejects position 2 THEN the error names that position at its field', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 422, urlSuffix: '/api/labor/packages' });
    await mockSettings(page);
    await mockPackages(page, { code: 'LABOR_PACKAGE_OPERATION_NOT_FOUND', position: '2', reference: 'xyz-9' });
    const dialog = await openCreateDialog(page);
    await dialog.getByLabel('Arbeitscode').fill('BRK-003');
    await dialog.getByRole('button', { name: 'Position hinzufügen' }).click();
    await dialog.getByLabel('Arbeitscode').nth(1).fill('xyz-9');
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    const rows = dialog.getByTestId('package-item-row');
    await expect(rows.nth(1).getByTestId('package-item-error')).toHaveText('Position 2: Arbeitswert „xyz-9“ nicht gefunden.');
    await expect(rows.nth(0).getByTestId('package-item-error')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await rows.nth(1).scrollIntoViewIfNeeded();
    await testInfo.attach('aut-2146-position-error-named-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });
});
