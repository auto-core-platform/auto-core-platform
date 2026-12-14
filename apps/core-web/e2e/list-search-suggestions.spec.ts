import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';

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
  await page.route(AutoCorePage.apiRouteMatcher(api), (route) => route.fulfill({ json: EMPTY_LIST }));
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
      await corePage.navigate(`${list.path}?search=${encodeURIComponent(list.term)}`);

      const suggestions = page.getByTestId('list-suggestions');
      await expect(suggestions).toContainText('Meinten Sie:');
      await expect(suggestions.getByRole('link', { name: list.title })).toHaveAttribute('href', list.href);
      await testInfo.attach(`list-suggestions-${list.type}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test.describe('List search suggestions: empty and error states (AUT-1249)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN nothing similar exists THEN the empty state stays without suggestions at 375px', async ({ page }, testInfo) => {
    await mockEmptyList(page, '/api/customers');
    await mockSuggestions(page, 'customer', []);
    await new AutoCorePage(page, '/customers').navigate('/customers?search=Zzzzzz');

    await expect(page.getByText('Keine Ergebnisse.')).toBeVisible();
    await expect(page.getByTestId('list-suggestions')).toHaveCount(0);
    await testInfo.attach('list-suggestions-none-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the suggestion request fails THEN the empty state stays without suggestions', async ({ page }, testInfo) => {
    await mockEmptyList(page, '/api/customers');
    await mockSuggestions(page, 'customer', [], 500);
    await new AutoCorePage(page, '/customers').navigate('/customers?search=Musterman');

    await expect(page.getByText('Keine Ergebnisse.')).toBeVisible();
    await expect(page.getByTestId('list-suggestions')).toHaveCount(0);
    await testInfo.attach('list-suggestions-error-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
