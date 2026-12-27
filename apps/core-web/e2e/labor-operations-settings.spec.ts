import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_SETTINGS } from './helpers/de-settings';
import { expectNoPageScroll } from './utils/phone-layout';
import { mockCommonSettingsApi } from './utils/settings-api-mocks';
import { trackErrors } from './utils/track-errors';

/**
 * AUT-2143: labor operations (code, AW, hourly rate) in Settings > Arbeit with bulk rate change.
 * The API is mocked; tenant scoping and the role matrix live in the backend e2e spec.
 */

type MockOperation = {
  id: string;
  code: string;
  description: string;
  standardAw: number;
  hourlyRate: number;
  categoryId: null;
  isActive: boolean;
};

const op = (
  id: string,
  code: string,
  description: string,
  rate: number,
  active = true,
): MockOperation => ({
  id,
  code,
  description,
  standardAw: 1.5,
  hourlyRate: rate,
  categoryId: null,
  isActive: active,
});

const t = DE_SETTINGS.labor.workValues;

async function json(
  page: Page,
  path: string | RegExp,
  body: unknown,
  status = 200,
) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );
}

async function mockSettings(page: Page) {
  await mockCommonSettingsApi(page);
  await json(page, '/api/inventory/locations/tree', []);
  await json(page, '/api/saved-views', []);
  await json(page, '/api/labor/packages', { items: [], nextCursor: null });
  await json(page, '/api/labor/price-groups', { data: [] });
  await json(page, '/api/labor/categories', {
    data: [],
    meta: { total: 0, topLevelCount: 0, childCount: 0 },
  });
}

/** Stateful fake of the operation endpoints (later routes win, so bulk-rate is registered last): list with search/inactive filter, create (409 on duplicate), patch, bulk rate. */
async function mockOperations(
  page: Page,
  initial: MockOperation[],
  failList = false,
) {
  const items = initial.map((entry) => ({ ...entry }));
  await page.route(/\/api\/labor\/operations\/[^/?]+$/, async (route) => {
    const id = route.request().url().split('/').pop() ?? '';
    const target = items.find((entry) => entry.id === id);
    Object.assign(target ?? {}, route.request().postDataJSON());
    if (target && route.request().postDataJSON().hourlyRate !== undefined)
      target.hourlyRate = route.request().postDataJSON().hourlyRate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(target),
    });
  });
  await page.route(
    AutoCorePage.apiRouteMatcher('/api/labor/operations'),
    async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          code: string;
          description: string;
          standardAw: number;
          hourlyRate: number;
        };
        if (items.some((entry) => entry.code === body.code)) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'exists' }),
          });
          return;
        }
        const created = op(
          `op-${items.length + 1}`,
          body.code,
          body.description,
          body.hourlyRate,
        );
        created.standardAw = body.standardAw;
        items.push(created);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
        return;
      }
      if (failList) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'boom' }),
        });
        return;
      }
      const url = new URL(route.request().url());
      const search = url.searchParams.get('search')?.toLowerCase() ?? '';
      const activeOnly = url.searchParams.get('isActive') === 'true';
      const data = items.filter(
        (entry) =>
          (!activeOnly || entry.isActive) &&
          (!search ||
            `${entry.code} ${entry.description}`
              .toLowerCase()
              .includes(search)),
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data,
          meta: { total: data.length, page: 1, limit: 25, totalPages: 1 },
        }),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher('/api/labor/operations/bulk-rate'),
    async (route) => {
      const body = route.request().postDataJSON() as {
        hourlyRate: number;
        includeRates?: number[];
        validFrom: string;
        search?: string;
        dryRun?: boolean;
      };
      const hits = items.filter(
        (entry) =>
          entry.isActive && (!body.search || entry.code.includes(body.search)),
      );
      // Like the API: without includeRates only the most frequent rate changes.
      const rates = [...new Set(hits.map((entry) => entry.hourlyRate))];
      const countOf = (rate: number) =>
        hits.filter((entry) => entry.hourlyRate === rate).length;
      const standardRate = [...rates].sort((a, b) => countOf(b) - countOf(a))[0];
      const included = body.includeRates ?? [standardRate];
      const changed = hits.filter(
        (entry) =>
          included.includes(entry.hourlyRate) &&
          entry.hourlyRate !== body.hourlyRate,
      );
      const groups = rates.sort().map((oldRate) => ({
        oldRate,
        newRate: body.hourlyRate,
        operationCount: countOf(oldRate),
        categoryCount: 0,
        selected: included.includes(oldRate),
      }));
      if (!body.dryRun)
        changed.forEach((entry) => (entry.hourlyRate = body.hourlyRate));
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          count: hits.length,
          changedCount: changed.length,
          skippedFixedPriceCount: 0,
          categoryCount: 0,
          plannedCount: 0,
          validFrom: body.validFrom,
          standardRate,
          groups,
          applied: !body.dryRun,
        }),
      });
    },
  );
}

const seeded = [
  op('o1', 'BRK-003', 'Bremsbeläge vorne', 95),
  op('o2', 'BRK-004', 'Bremsscheiben', 95),
  op('o3', 'OLD-001', 'Altleistung', 80, false),
];

async function openSection(page: Page) {
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate(
    '/settings/labor',
  );
  await expect(page.getByTestId('labor-operations-section')).toBeVisible();
}

async function expectDialogControlsTouchSized(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await openSection(page);
  await page
    .getByTestId('labor-operations-section')
    .getByRole('button', { name: t.bulk.open })
    .click();
  const dialog = page.getByRole('dialog', { name: t.bulk.title });
  await expect(dialog).toBeVisible();
  // Checkboxes keep a 16px box with a 44px hit area (AUT-2341), so their label rows are measured instead.
  const controls = dialog.locator('button:visible:not([role="checkbox"]), input:visible, select:visible');
  const count = await controls.count();
  expect(count).toBeGreaterThan(2);
  for (let index = 0; index < count; index += 1) {
    const measured = await controls.nth(index).boundingBox();
    expect(
      measured?.height,
      `dialog control ${index} height at ${width}px touch`,
    ).toBeGreaterThanOrEqual(44);
  }
}

test.describe('AUT-2143: labor operations settings', () => {
  test('WHEN an operation is created THEN it is listed; a duplicate code shows an error', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const errors = trackErrors(page);
    await mockSettings(page);
    await mockOperations(page, seeded);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');

    await section.getByRole('button', { name: new RegExp(t.add) }).click();
    const dialog = page.getByRole('dialog', { name: t.addTitle });
    await dialog.getByLabel(t.code).fill('AC-001');
    await dialog.getByLabel(t.text).fill('Klimaservice');
    await dialog.getByLabel(t.aw).fill('2');
    await dialog.getByLabel(t.rate).fill('95');
    await dialog.getByRole('button', { name: t.save }).click();
    await expect(dialog).toBeHidden();
    await expect(
      section.getByTestId('labor-operation-row').filter({ hasText: 'AC-001' }),
    ).toContainText('Klimaservice');
    expect(errors).toEqual([]);
    await testInfo.attach('aut-2143-operation-created-de-1280', {
      body: await section.screenshot(),
      contentType: 'image/png',
    });

    await section.getByRole('button', { name: new RegExp(t.add) }).click();
    const again = page.getByRole('dialog', { name: t.addTitle });
    await again.getByLabel(t.code).fill('BRK-003');
    await again.getByLabel(t.text).fill('Duplicate');
    await again.getByLabel(t.aw).fill('1');
    await again.getByLabel(t.rate).fill('95');
    await again.getByRole('button', { name: t.save }).click();
    await expect(again.getByRole('alert')).toHaveText(t.errors.duplicate);
    await testInfo.attach('aut-2143-operation-duplicate-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN searching THEN the list is filtered; no hits show the empty state', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockSettings(page);
    await mockOperations(page, seeded);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');

    await section.getByLabel(t.searchAria).fill('scheiben');
    await expect(section.getByTestId('labor-operation-row')).toHaveCount(1);
    await expect(section.getByTestId('labor-operation-row')).toContainText(
      'BRK-004',
    );
    await section.getByLabel(t.searchAria).fill('zzz');
    await expect(section.getByText(t.empty)).toBeVisible();
    await testInfo.attach('aut-2143-operations-empty-de-1280', {
      body: await section.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the list fails to load THEN an error with retry is shown', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockSettings(page);
    await mockOperations(page, seeded, true);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');
    await expect(section.getByRole('button', { name: t.retry })).toBeVisible();
    await testInfo.attach('aut-2143-operations-error-de-1280', {
      body: await section.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the bulk rate is entered THEN old and new rates show; applying keeps the special rate', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await mockSettings(page);
    await mockOperations(page, [...seeded, op('o4', 'ELE-001', 'Elektrikdiagnose', 140)]);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');

    await section.getByRole('button', { name: t.bulk.open }).click();
    const dialog = page.getByRole('dialog', { name: t.bulk.title });
    await dialog.getByLabel(t.bulk.rate).fill('105');
    const preview = dialog.getByTestId('labor-bulk-preview');
    await expect(preview).toContainText('3 Positionen, 2 ändern sich');
    await expect(preview).toContainText('€ 95,00 → € 105,00');
    await expect(preview).toContainText('€ 140,00 bleibt');
    await expectNoPageScroll(page);
    await preview.scrollIntoViewIfNeeded();
    await testInfo.attach('aut-3443-bulk-rate-preview-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: t.bulk.apply }).click();
    await expect(dialog).toBeHidden();
    const rows = section.getByTestId('labor-operation-row');
    await expect(rows.filter({ hasText: 'BRK-003' })).toContainText('105,00');
    await expect(rows.filter({ hasText: 'ELE-001' })).toContainText('140,00');
    expect(errors).toEqual([]);
    await testInfo.attach('aut-3443-special-rate-kept-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    });
  });

  test.describe('coarse pointer on a tablet (AUT-1262)', () => {
    test.use({ hasTouch: true });

    test('WHEN the bulk rate dialog opens at 768px and 1280px with touch THEN its buttons and input are at least 44px', async ({
      page,
    }, testInfo) => {
      await mockSettings(page);
      await mockOperations(page, seeded);

      await test.step('bulk dialog controls at 768px touch', async () => {
        await expectDialogControlsTouchSized(page, 768);
        await expect(page.getByRole('dialog', { name: t.bulk.title })).toBeVisible();
        await testInfo.attach('aut-1262-dialog-controls-touch-de-768', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });

      await test.step('bulk dialog controls at 1280px touch', async () => {
        await expectDialogControlsTouchSized(page, 1280);
        await expect(page.getByRole('dialog', { name: t.bulk.title })).toBeVisible();
        await testInfo.attach('aut-1262-dialog-controls-touch-de-1280', {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    });
  });

  test('WHEN BRK-004 is deactivated THEN it leaves the list, shows as inactive and can be reactivated', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const errors = trackErrors(page);
    await mockSettings(page);
    await mockOperations(page, seeded);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');

    await test.step('edit BRK-003 rate to 105 €', async () => {
      await expect(section.getByTestId('labor-operation-row')).toHaveCount(2);

      await section
        .getByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-003') })
        .click();
      const dialog = page.getByRole('dialog', { name: t.editTitle });
      await dialog.getByLabel(t.rate).fill('105');
      await dialog.getByRole('button', { name: t.save }).click();
      await expect(dialog).toBeHidden();
      await expect(
        section.getByTestId('labor-operation-row').filter({ hasText: 'BRK-003' }),
      ).toContainText('105,00');
      await expect(
        section.getByTestId('labor-operation-row').filter({ hasText: 'BRK-003' }),
      ).toContainText('1,5 AW');
      expect(errors).toEqual([]);
      await testInfo.attach('aut-2143-operation-rate-105-de-1280', {
        body: await section.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('deactivate and reactivate BRK-004', async () => {
      const row = section
        .getByTestId('labor-operation-row')
        .filter({ hasText: 'BRK-004' });

      await section
        .getByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-004') })
        .click();
      const dialog = page.getByRole('dialog', { name: t.editTitle });
      await dialog.getByLabel(t.active).uncheck();
      await dialog.getByRole('button', { name: t.save }).click();
      await expect(dialog).toBeHidden();
      await expect(row).toHaveCount(0);

      await section.getByLabel(t.showInactive).check();
      await expect(row).toContainText(t.inactive);
      await testInfo.attach('aut-2143-operation-inactive-de-1280', {
        body: await section.screenshot(),
        contentType: 'image/png',
      });

      await row.getByRole('button').click();
      const again = page.getByRole('dialog', { name: t.editTitle });
      await again.getByLabel(t.active).check();
      await again.getByRole('button', { name: t.save }).click();
      await expect(again).toBeHidden();
      await expect(row).not.toContainText(t.inactive);
      expect(errors).toEqual([]);
      await testInfo.attach('aut-2143-operation-reactivated-de-1280', {
        body: await section.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  test('WHEN the section is opened at 375px THEN it fits and targets are at least 44px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettings(page);
    await mockOperations(page, seeded);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');
    await expect(section.getByTestId('labor-operation-row')).toHaveCount(2);
    await expectNoPageScroll(page);
    for (const target of [
      section.getByRole('button', { name: new RegExp(t.add) }),
      section.getByRole('button', { name: t.bulk.open }),
      section.getByTestId('labor-operation-row').first().getByRole('button'),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach('aut-2143-operations-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-3453: WHEN an advisor opens the labor settings THEN the work values are listed without change buttons', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await mockSettings(page);
    await mockOperations(page, seeded);
    await openSection(page);
    const section = page.getByTestId('labor-operations-section');

    await expect(section.getByTestId('labor-operation-row').first()).toBeVisible();
    await expect(page.getByTestId('settings-read-only-hint')).toBeVisible();
    await expect(section.getByRole('button', { name: t.bulk.open })).toHaveCount(0);
    await expect(section.getByRole('button', { name: new RegExp(t.add) })).toHaveCount(0);
    await expect(section.locator('li button')).toHaveCount(0);
    await expectNoPageScroll(page);
    expect(errors).toEqual([]);
    await testInfo.attach('labor-advisor-read-only-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
