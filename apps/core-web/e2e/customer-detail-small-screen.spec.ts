import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { expectNoPageScroll } from './utils/phone-layout';

/** AUT-2837: on phone and tablet the tabs come first and the contact card keeps secondary fields behind "Mehr". */

const CUSTOMER_ID = 'cust-small-screen-001';

async function mockJson(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockDetail(page: Page, openOrders = true) {
  await mockNoLegacyDocuments(page);
  await ensureDefaultScopeContextHandshake(page);
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  });
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] });
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}(\\?.*)?$`), {
    ...createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Leonie',
      last_name: 'Leitner',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    }),
    open_workshop_orders: openOrders
      ? [{ id: 'wo-7', order_number: 'WO-2026-0007', status: 'INTAKE', createdAt: '2026-01-05T10:00:00.000Z', tasks: [] }]
      : [],
    open_sales_orders: [],
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  const { width } = viewport;
  test.describe(`Customer detail small screen (AUT-2837) ${width}px`, () => {
    test.use({ viewport });

    test('WHEN the detail opens THEN every tab is in view without scrolling and the page has no sideways overflow', async ({ page }, testInfo) => {
      await mockDetail(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const tabs = page.getByRole('tablist').getByRole('tab');
      // The history tab drops out once the empty prior-system history has loaded.
      await expect(tabs).toHaveCount(5);
      await expect(page.getByRole('tab', { name: DE_CUSTOMERS.consent.tab })).toBeVisible();
      for (const tab of await tabs.all()) {
        await expect(tab).toBeInViewport({ ratio: 1 });
        expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-detail-tabs-first-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN ?tab=orders is opened THEN the open order is in view', async ({ page }, testInfo) => {
      await mockDetail(page);
      await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);

      await expect(page.getByText('WO-2026-0007')).toBeInViewport();
      await testInfo.attach(`customer-detail-tab-orders-in-view-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN ?tab=orders has no open order THEN the empty state is in view', async ({ page }, testInfo) => {
      await mockDetail(page, false);
      await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);

      await expect(page.getByText(DE_CUSTOMERS.detail.tables.noActiveOrders)).toBeInViewport();
      await testInfo.attach(`customer-detail-tab-orders-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the contact card is read THEN phone, e-mail and address show and the rest opens with "Mehr"', async ({ page }, testInfo) => {
      await mockDetail(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const card = page.getByTestId('customer-contact-card');
      const { fields } = DE_CUSTOMERS.detail;
      for (const label of [fields.phone, fields.email, fields.street, fields.zip, fields.city, fields.country]) {
        await expect(card.getByText(label, { exact: true })).toBeVisible();
      }
      await expect(card.getByText(fields.firstName, { exact: true })).toBeHidden();
      await expect(card.getByText(`${fields.vatId}:`)).toBeHidden();
      // The fixed bottom nav covers the lower card on phones: hide it for the card shots only.
      await page.addStyleTag({ content: 'nav[data-phone-nav] { visibility: hidden !important; }' });
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-contact-card-collapsed-de-${width}`, { body: await card.screenshot(), contentType: 'image/png' });

      const more = card.getByRole('button', { name: DE_CUSTOMERS.detail.contactMore, exact: true });
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await more.click();

      await expect(card.getByText(fields.firstName, { exact: true })).toBeVisible();
      await expect(card.getByText(`${fields.vatId}:`)).toBeVisible();
      await expect(card.getByRole('button', { name: DE_CUSTOMERS.detail.contactLess, exact: true })).toHaveAttribute('aria-expanded', 'true');
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-contact-card-expanded-de-${width}`, { body: await card.screenshot(), contentType: 'image/png' });
    });
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  const { width } = viewport;
  test.describe(`Customer detail long history (AUT-2837) ${width}px`, () => {
    test.use({ viewport });

    test('WHEN the history has more pages THEN the contact card is reachable and no further page loads by scrolling', async ({ page }, testInfo) => {
      await mockDetail(page);
      const cursors: (string | null)[] = [];
      await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) => {
        const cursor = new URL(route.request().url()).searchParams.get('cursor');
        cursors.push(cursor);
        const offset = cursor ? 25 : 0;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: Array.from({ length: 25 }, (_, i) => ({
              id: `inv-${offset + i}`,
              type: 'invoice',
              occurred_at: '2026-04-01T10:00:00.000Z',
              title: `RE-2026-${String(offset + i + 1).padStart(4, '0')}`,
              ref_id: `inv-${offset + i}`,
              ref_link: null,
              summary: { status: 'PAID', total_gross: 100 },
            })),
            meta: { nextCursor: cursor ? null : 'page-2', hasNextPage: !cursor, limit: 25 },
          }),
        });
      });
      await page.goto(`/customers/${CUSTOMER_ID}`);

      // The end of the first page is where scrolling used to load the next one.
      const loadMore = page.getByRole('button', { name: DE_CUSTOMERS.activity.loadMore });
      await loadMore.scrollIntoViewIfNeeded();
      await expect(loadMore).toBeInViewport();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const card = page.getByTestId('customer-contact-card');
      await card.getByText(DE_CUSTOMERS.detail.contactInformation).scrollIntoViewIfNeeded();
      await expect(card.getByText(DE_CUSTOMERS.detail.contactInformation)).toBeInViewport();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      expect(cursors).toEqual([null]);
      await testInfo.attach(`customer-detail-long-history-card-reachable-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await loadMore.click();
      await expect(page.getByText('RE-2026-0050')).toBeVisible();
      expect(cursors).toEqual([null, 'page-2']);
    });
  });
}

test.describe('Customer detail desktop (AUT-2837) 1440px', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('WHEN ?tab=orders is opened THEN the full card stays left of the tabs without "Mehr"', async ({ page }, testInfo) => {
    await mockDetail(page);
    await page.goto(`/customers/${CUSTOMER_ID}?tab=orders`);

    await expect(page.getByText('WO-2026-0007')).toBeInViewport();
    const card = page.getByTestId('customer-contact-card');
    await expect(card.getByText(DE_CUSTOMERS.detail.fields.firstName, { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: DE_CUSTOMERS.detail.contactMore, exact: true })).toBeHidden();
    const cardBox = (await card.boundingBox())!;
    const tabsBox = (await page.getByRole('tablist').boundingBox())!;
    expect(cardBox.x + cardBox.width).toBeLessThan(tabsBox.x);
    await expectNoPageScroll(page);
    await testInfo.attach('customer-detail-desktop-unchanged-de-1440', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
