import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { trackErrors } from './utils/track-errors';

/** AUT-3433: the category's default hourly rate reads German notation on all three inputs. API mocked. */

const t = DE_SETTINGS.labor.categories;

/** Ordered so that each step changes the rate: the list sends nothing for an unchanged one. */
const NOTATIONS = [
  ['1.200', 1200],
  ['95,50', 95.5],
  ['1.200,50', 1200.5],
  ['95.50', 95.5],
] as const;

type Category = {
  id: string;
  name: string;
  description: null;
  sort_order: number;
  parent_id: null;
  default_hourly_rate: number | null;
  is_active: boolean;
  children: never[];
};

const category = (id: string, name: string, rate: number | null): Category => ({
  id,
  name,
  description: null,
  sort_order: 10,
  parent_id: null,
  default_hourly_rate: rate,
  is_active: true,
  children: [],
});

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

/** Stateful category API; `writes` holds every rate the page sent. */
async function openLabor(page: Page, items: Category[]) {
  const writes: unknown[] = [];
  await page.setViewportSize({ width: 375, height: 812 });
  await mockCommonSettingsApi(page);
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/saved-views', []);
  await json(page, '/api/labor/price-groups', { data: [] });
  await json(page, '/api/labor/operations', { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 0 } });
  await json(page, '/api/labor/packages', { items: [], nextCursor: null });
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string; default_hourly_rate?: number };
      writes.push(body.default_hourly_rate);
      const created = category(`cat-${items.length + 1}`, body.name, body.default_hourly_rate ?? null);
      items.push(created);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: items, meta: { total: items.length, topLevelCount: items.length, childCount: 0 } }),
    });
  });
  await page.route(/\/api\/labor\/categories\/[^/?]+$/, async (route) => {
    const target = items.find((item) => route.request().url().endsWith(item.id))!;
    const body = route.request().postDataJSON() as { default_hourly_rate: number | null };
    writes.push(body.default_hourly_rate);
    target.default_hourly_rate = body.default_hourly_rate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(target) });
  });
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
  return writes;
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

const openInline = (page: Page) => page.getByTitle(t.tree.rateTitle).first().click();
const inlineField = (page: Page) => page.getByRole('textbox', { name: t.addDialog.defaultRate, exact: true }).first();
const openEdit = (page: Page) => page.getByRole('button', { name: t.tree.editAria.replace('{{name}}', 'Motor') }).click();

test.describe('AUT-3433: category default hourly rate notation', () => {
  test('WHEN a category is created with each notation THEN the API receives the typed amount', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await openLabor(page, []);
    for (const [index, [text, rate]] of NOTATIONS.entries()) {
      await page.locator('#add-category-name').fill(`Kategorie ${index + 1}`);
      await page.locator('#add-category-rate').fill(text);
      await page.locator('#add-category-rate').press('Enter');
      await expect.poll(() => writes.at(index)).toBe(rate);
      await expect(page.locator('#add-category-name')).toHaveValue('');
    }
    await expect(page.getByText('€ 1.200,50')).toBeVisible();
    await page.getByText('€ 1.200,50').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'aut-3433-rate-created-de-375');
    expect(errors).toEqual([]);
  });

  test('WHEN the rate is edited in the list with each notation THEN the API receives the typed amount', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await openLabor(page, [category('cat-1', 'Motor', 100)]);
    for (const [index, [text, rate]] of NOTATIONS.entries()) {
      await openInline(page);
      await inlineField(page).fill(text);
      await inlineField(page).press('Enter');
      await expect.poll(() => writes.at(index)).toBe(rate);
      await expect(page.getByTitle(t.tree.rateTitle)).toBeVisible();
    }
    await shot(page, testInfo, 'aut-3433-rate-inline-saved-de-375');
    expect(errors).toEqual([]);
  });

  test('WHEN the rate is saved in the edit dialog with each notation THEN the API receives the typed amount', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await openLabor(page, [category('cat-1', 'Motor', 100)]);
    for (const [index, [text, rate]] of NOTATIONS.entries()) {
      await openEdit(page);
      await page.locator('#edit-category-rate').fill(text);
      if (index === NOTATIONS.length - 1) await shot(page, testInfo, 'aut-3433-rate-edit-dialog-de-375');
      await page.getByRole('button', { name: t.editDialog.submit }).click();
      await expect.poll(() => writes.at(index)).toBe(rate);
      await expect(page.getByRole('alertdialog')).toBeHidden();
    }
    expect(errors).toEqual([]);
  });

  test('WHEN the rate is unreadable THEN each input flags the field and sends nothing', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await openLabor(page, [category('cat-1', 'Motor', 100)]);
    const error = page.getByRole('alert').filter({ hasText: t.invalidRate });

    await page.locator('#add-category-name').fill('Karosserie');
    await page.locator('#add-category-rate').fill('1,200.50');
    await page.locator('#add-category-rate').press('Enter');
    await expect(page.locator('#add-category-rate')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#add-category-rate')).toHaveValue('1,200.50');
    await error.scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'aut-3433-rate-invalid-add-de-375');
    await page.locator('#add-category-rate').fill('');

    await openInline(page);
    await inlineField(page).fill('abc');
    await inlineField(page).press('Enter');
    await expect(error).toBeVisible();
    await expect(inlineField(page)).toHaveValue('abc');
    await shot(page, testInfo, 'aut-3433-rate-invalid-inline-de-375');
    await inlineField(page).press('Escape');

    await openEdit(page);
    await page.locator('#edit-category-rate').fill('12,345');
    await page.getByRole('button', { name: t.editDialog.submit }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expect(error).toBeVisible();
    await shot(page, testInfo, 'aut-3433-rate-invalid-edit-de-375');

    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
});
