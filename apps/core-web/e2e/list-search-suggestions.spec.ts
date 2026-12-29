import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockSalesOrder, createMockWorkshopOrder } from './utils/mock-factories';
import { trackErrors } from './utils/track-errors';

/** AUT-1249: an empty list search offers "Meinten Sie: …" with the similar records of the same entity. */

const EMPTY_LIST = {
  data: [],
  meta: { total: 0, page: 1, limit: 10, pageCount: 0, totalPages: 0, nextCursor: null, hasNextPage: false },
};

const LISTS = [
  { type: 'customer', path: '/customers', api: '/api/customers', title: 'Max Mustermann', href: '/customers/cust-1', term: 'Musterman' },
  { type: 'vehicle', path: '/vehicles', api: '/api/vehicles', title: 'VW Golf', href: '/vehicles/veh-1', term: 'Gollf' },
  { type: 'part', path: '/inventory', api: '/api/inventory', title: 'Bremsscheibe', href: '/inventory/part-1/ledger?sku=BS-1', term: 'Bremsscheibbe' },
  { type: 'vendor', path: '/vendors', api: '/api/vendors', title: 'Mahle Parts Direct', href: '/vendors/ven-1', term: 'mahel' },
] as const;

async function mockEmptyList(page: Page, api: string) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`${api}/capped-count`), (route) => route.fulfill({ json: { count: 0, isCapped: false } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(api), (route) => route.fulfill({ json: EMPTY_LIST }));
}

/** The toolbar search box, typed into like a user (not a `?search=` URL). */
async function typeSearch(page: Page, term: string) {
  const input = page.getByRole('main').getByRole('textbox').first();
  await input.fill(term);
  await expect(input).toHaveValue(term);
}

async function mockSuggestions(page: Page, type: string, results: unknown[], status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({
      status,
      contentType: 'application/x-ndjson',
      body: status === 200 ? `${JSON.stringify({ type, results })}\n` : '{}',
    }),
  );
}

for (const list of LISTS) {
  test.describe(`List search suggestions: ${list.type} (AUT-1249)`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test(`WHEN ${list.path} has no exact hit THEN the empty state offers "Meinten Sie: ${list.title}"`, async ({ page }, testInfo) => {
      await mockEmptyList(page, list.api);
      await mockSuggestions(page, list.type, [
        { type: list.type, id: `${list.type}-1`, title: list.title, subtitle: null, href: list.href, score: 0.3, fuzzy: true },
      ]);
      const corePage = new AutoCorePage(page, list.path);
      await corePage.navigate(list.path);
      await typeSearch(page, list.term);

      const suggestions = page.getByTestId('list-suggestions');
      await expect(suggestions).toContainText('Meinten Sie:');
      await expect(suggestions.getByRole('link', { name: list.title })).toHaveAttribute('href', list.href);
      await testInfo.attach(`list-suggestions-${list.type}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });

      await suggestions.getByRole('link', { name: list.title }).click();
      await expect(page).toHaveURL(new RegExp(`${list.href.split('?')[0]}`));
    });
  });
}

test.describe('List search suggestions: empty and error states (AUT-1249)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN nothing similar exists THEN the empty state stays without suggestions at 375px', async ({ page }, testInfo) => {
    await mockEmptyList(page, '/api/customers');
    await mockSuggestions(page, 'customer', []);
    await new AutoCorePage(page, '/customers').navigate('/customers');
    await typeSearch(page, 'Zzzzzz');

    await expect(page.getByText('Keine Treffer für „Zzzzzz“')).toBeVisible();
    await expect(page.getByTestId('list-suggestions')).toHaveCount(0);
    await testInfo.attach('list-suggestions-none-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the suggestion request fails THEN the empty state stays without suggestions', async ({ page }, testInfo) => {
    await mockEmptyList(page, '/api/customers');
    await mockSuggestions(page, 'customer', [], 500);
    await new AutoCorePage(page, '/customers').navigate('/customers');
    await typeSearch(page, 'Musterman');

    await expect(page.getByText('Keine Treffer für „Musterman“')).toBeVisible();
    await expect(page.getByTestId('list-suggestions')).toHaveCount(0);
    await testInfo.attach('list-suggestions-error-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('List search suggestions: employee (AUT-1249)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('WHEN no employee matches a typo THEN "Meinten Sie" narrows the list to the suggested employee', async ({ page }, testInfo) => {
    const employee = (id: string, name: string) => ({
      id,
      name,
      role: 'MECHANIC',
      isActive: true,
      sortOrder: 0,
      userId: null,
      motherLanguageCode: null,
      hiredOn: '2026-01-01',
      annualLeaveMinutes: 12875,
      carryoverMinutes: 0,
      leaveBalanceYear: 2026,
      remainingLeaveMinutes: 12875,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const rows = [employee('11111111-1111-4111-8111-111111111111', 'Max Mustermann'), employee('11111111-1111-4111-8111-111111111112', 'Eva Berger')];
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
      route.fulfill({ json: { data: rows, meta: { total: rows.length, page: 1, limit: 100, totalPages: 1 } } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }));
    await mockSuggestions(page, 'employee', [
      { type: 'employee', id: rows[0].id, title: 'Max Mustermann', subtitle: null, href: '/hr/employees', score: 0.3, fuzzy: true },
    ]);
    await new AutoCorePage(page, '').navigate('/hr/employees');

    await typeSearch(page, 'Mustrmann');
    const suggestions = page.getByTestId('list-suggestions');
    await expect(suggestions.getByRole('button', { name: 'Max Mustermann' })).toBeVisible();
    await testInfo.attach('list-suggestions-employee-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await suggestions.getByRole('button', { name: 'Max Mustermann' }).click();
    await expect(page.getByTestId('list-suggestions')).toHaveCount(0);
    await expect(page.getByRole('table').getByText('Max Mustermann')).toBeVisible();
    await testInfo.attach('list-suggestions-employee-narrowed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Sales order search suggestion (AUT-3365)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN "Hubber" finds no order THEN "Meinten Sie: Johanna Huber" searches the list and finds it', async ({ page }, testInfo) => {
    const order = createMockSalesOrder({ id: 'so-huber', order_number: 'SO-2026-0001' });
    await mockEmptyList(page, '/api/sales-orders');
    await mockCursorList(page, {
      path: '/api/sales-orders',
      rows: [order],
      filterRows: (rows, params) => (params.get('search') === 'Johanna Huber' ? rows : []),
    });
    await mockSuggestions(page, 'customer', [
      { type: 'customer', id: 'cust-1', title: 'Johanna Huber', subtitle: null, href: '/customers/cust-1', score: 0.3, fuzzy: true },
    ]);
    await new AutoCorePage(page, '/sales-orders').navigate('/sales-orders');
    await typeSearch(page, 'Hubber');

    await page.getByTestId('list-suggestions').getByRole('button', { name: 'Johanna Huber' }).click();

    await expect(page.getByText('SO-2026-0001')).toBeVisible();
    await testInfo.attach('sales-order-search-suggestion-applied-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Workshop order search suggestion (AUT-4024)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN "Wagnr" finds no work order THEN "Meinten Sie: Franz Wagner" searches the list and finds it', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const order = createMockWorkshopOrder({ id: 'ws-wagner', order_number: 'WO-2026-0072' });
    await mockEmptyList(page, '/api/workshop/orders');
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ json: { mechanics: [], bays: [] } }),
    );
    await mockCursorList(page, {
      path: '/api/workshop/orders',
      rows: [order],
      filterRows: (rows, params) => (params.get('search') === 'Franz Wagner' ? rows : []),
    });
    await mockSuggestions(page, 'customer', [
      { type: 'customer', id: 'cust-1', title: 'Franz Wagner', subtitle: null, href: '/customers/cust-1', score: 0.3, fuzzy: true },
    ]);
    await new AutoCorePage(page, '/workshop/orders').navigate('/workshop/orders');
    await typeSearch(page, 'Wagnr');

    const suggestion = page.getByTestId('list-suggestions').getByRole('button', { name: 'Franz Wagner' });
    await expect.poll(async () => Math.round((await suggestion.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await suggestion.click();

    await expect(page.getByText('WO-2026-0072').first()).toBeVisible();
    await testInfo.attach('workshop-order-search-suggestion-applied-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});
