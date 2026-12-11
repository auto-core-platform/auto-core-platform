import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { expectNoPageScroll } from './utils/phone-layout';
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';

/**
 * AUT-1177: labor price groups in Settings > Arbeit, the Cmd+K action and the price group select on the customer.
 * The API is mocked; the role matrix and tenant isolation live in the backend e2e spec.
 */

type MockRate = { id: string; hourly_rate: number; valid_from: string };
type MockGroup = {
  id: string;
  code: string;
  name: string;
  hourly_rate: number;
  rates: MockRate[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

const NOW = new Date().toISOString();
const group = (id: string, code: string, name: string, rate: number, active = true): MockGroup => ({
  id,
  code,
  name,
  hourly_rate: rate,
  rates: [],
  is_active: active,
  created_at: NOW,
  updated_at: NOW,
});

const seeded = [group('pg-1', 'SYN-A', 'Synthetic A', 95.5), group('pg-2', 'SYN-OLD', 'Synthetic retired', 70, false)];
const t = DE_SETTINGS.labor.priceGroups;

async function json(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockSettings(page: Page) {
  await json(page, '/api/finance/settings', createMockFinanceSettings());
  await json(page, '/api/finance/revenue-groups', []);
  await json(page, '/api/brands', createMockListResponse([]));
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/labor/categories', { data: [], meta: { total: 0, topLevelCount: 0, childCount: 0 } });
}

/** Stateful fake of the price group endpoints; a duplicate code answers 409 like the API. */
async function mockPriceGroups(page: Page, initial: MockGroup[]) {
  const groups = [...initial];
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Omit<MockGroup, 'id' | 'created_at' | 'updated_at'>;
      if (groups.some((entry) => entry.code === body.code)) {
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'exists' }) });
        return;
      }
      const created = group(`pg-${groups.length + 1}`, body.code, body.name, body.hourly_rate, body.is_active);
      groups.push(created);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: groups }) });
  });
}

async function openSection(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate('/settings/labor');
  await expect(page.getByTestId('price-groups-section')).toBeVisible();
}

test.describe('AUT-1177: labor price groups settings', () => {

  test('WHEN the section is opened at 375px THEN rows are readable and targets are at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettings(page);
    await mockPriceGroups(page, seeded);
    await openSection(page);

    const rows = page.getByTestId('price-group-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText(t.inactive);
    await expectNoPageScroll(page);
    for (const target of [page.getByTestId('price-groups-section').getByRole('button', { name: new RegExp(t.add) }), rows.first().getByRole('button')]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach('aut-1177-price-groups-de-375', { body: await page.getByTestId('price-groups-section').screenshot(), contentType: 'image/png' });
  });

  test('AUT-2144: WHEN the rate is changed THEN "Gültig ab" and the open lines with the old rate are shown, and the date is sent', async ({ page }, testInfo) => {
    const now = new Date();
    const firstOfNextMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)).toISOString().slice(0, 10);
    const [year, month, day] = firstOfNextMonth.split('-');
    await mockSettings(page);
    await mockPriceGroups(page, [group('pg-1', 'FLOTTE', 'Flotte', 112.5)]);
    let impactQuery: URLSearchParams | undefined;
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups/pg-1/rate-impact'), (route) => {
      impactQuery = new URL(route.request().url()).searchParams;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open_positions: 12 }) });
    });
    let patched: Record<string, unknown> | undefined;
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups/pg-1'), (route) => {
      patched = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(group('pg-1', 'FLOTTE', 'Flotte', 112.5)) });
    });
    await openSection(page);

    await page.getByTestId('price-group-row').first().getByRole('button').click();
    await expect(page.getByTestId('price-group-rate-change')).toHaveCount(0);
    await page.getByLabel(t.rate).fill('125');
    await page.getByRole('textbox', { name: t.rateChange.validFrom }).fill(`${day}.${month}.${year}`);
    await expect(page.getByTestId('price-group-rate-impact')).toContainText('12 offene Positionen');
    expect(impactQuery?.get('valid_from')).toBe(firstOfNextMonth);
    expect(impactQuery?.get('hourly_rate')).toBe('125');
    await testInfo.attach('aut-2144-rate-valid-from-impact-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('button', { name: t.save }).click();
    await expect.poll(() => patched).toMatchObject({ hourly_rate: 125, valid_from: firstOfNextMonth });
  });

  test('AUT-2144: WHEN a rate is planned THEN the row and the history show it at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettings(page);
    const planned = {
      ...group('pg-1', 'FLOTTE', 'Flotte', 112.5),
      rates: [
        { id: 'r2', hourly_rate: 130, valid_from: '2999-01-01' },
        { id: 'r1', hourly_rate: 112.5, valid_from: '2020-01-01' },
      ],
    };
    await mockPriceGroups(page, [planned]);
    await openSection(page);

    await expect(page.getByTestId('price-group-planned-rate')).toContainText('Ab 01.01.2999');
    await page.getByTestId('price-group-row').first().getByRole('button').click();
    const history = page.getByTestId('price-group-rate-history');
    await expect(history.getByTestId('price-group-rate-history-row')).toHaveCount(2);
    await expect(history).toContainText(t.rateChange.planned);
    await expectNoPageScroll(page);
    await testInfo.attach('aut-2144-rate-history-planned-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
