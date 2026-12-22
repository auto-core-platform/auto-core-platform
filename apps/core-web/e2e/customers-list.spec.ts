
import { expectNoCriticalA11yViolations } from "./utils/a11y";
import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { mockCursorList, requestedBlocks } from './utils/cursor-list-mock';
import { DE_COMMON } from './helpers/de-common';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { pageOverflow, PHONE_WIDTHS } from './utils/phone-layout';
import { emailLayout } from './utils/email-layout';
import {
  closeListPeekSheet,
  expectListPeekForRecord,
  openListPeekInFull,
} from './helpers/peek-list';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page); });

/**
 * AUT-220: Clicking a customer row must open that customer's peek sheet; Open in full reaches detail.
 */
test.describe('Customers list row navigation (AUT-220)', () => {
  const customers = [
    createMockCustomer({
      id: 'cust-klaus',
      first_name: 'Klaus',
      last_name: 'Kombi',
      email: 'klaus@logistik.at',
    }),
    createMockCustomer({
      id: 'cust-susi',
      first_name: 'Susi',
      last_name: 'Sorglos',
      email: 'susi@sorglos.at',
    }),
    createMockCustomer({
      id: 'cust-max',
      first_name: 'Max',
      last_name: 'Mustermann3',
      email: 'max@example.at',
    }),
    createMockCustomer({
      id: 'cust-thomas',
      first_name: 'Thomas',
      last_name: 'Turboschrauber',
      email: 'thomas@tuning.at',
    }),
    createMockCustomer({
      id: 'cust-anna',
      first_name: 'Anna',
      last_name: 'Alpin',
      email: 'anna@berge.at',
      phone: '+43 660 1234567',
    }),
  ];

  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(customers)),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/customers\/[^/?]+$/), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const id = route.request().url().match(/\/customers\/([^/?]+)/)?.[1] ?? '';
      const customer = customers.find((entry) => entry.id === id);
      await route.fulfill({
        status: customer ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(customer ?? { message: 'not found' }),
      });
    });
  });

  async function clickRowAndExpectPeek(
    page: import('@playwright/test').Page,
    label: string,
    expectedId: string,
    sheetHeading: string,
  ) {
    const row = page.locator('[data-table-row="true"]').filter({ hasText: label }).first();
    await expect(row).toBeVisible();
    await row.getByText(label).click();
    await expectListPeekForRecord(page, expectedId, sheetHeading);
    await closeListPeekSheet(page);
  }

  test('each row opens the matching customer peek and Open in full reaches detail', async ({ page }) => {
    await test.step('each row opens the matching peek and Open in full reaches detail', async () => {
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await expectNoCriticalA11yViolations(page);

      await clickRowAndExpectPeek(page, 'Max Mustermann3', 'cust-max', 'Max Mustermann3');
      await clickRowAndExpectPeek(page, 'Anna Alpin', 'cust-anna', 'Anna Alpin');
      await clickRowAndExpectPeek(page, 'Klaus Kombi', 'cust-klaus', 'Klaus Kombi');
      await clickRowAndExpectPeek(page, 'Susi Sorglos', 'cust-susi', 'Susi Sorglos');
      await clickRowAndExpectPeek(page, 'Thomas Turboschrauber', 'cust-thomas', 'Thomas Turboschrauber');

      const annaRow = page.locator('[data-table-row="true"]').filter({ hasText: 'Anna Alpin' }).first();
      await annaRow.getByText('Anna Alpin').click();
      await expectListPeekForRecord(page, 'cust-anna', 'Anna Alpin');
      await openListPeekInFull(page);
      await expect(page).toHaveURL(/\/customers\/cust-anna$/);
    });

    await test.step('mouse click at the row center opens the matching customer peek', async () => {
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');

      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Anna Alpin' }).first();
      await expect(row).toBeVisible();
      const box = await row.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expectListPeekForRecord(page, 'cust-anna', 'Anna Alpin');
      await openListPeekInFull(page);
      await expect(page).toHaveURL(/\/customers\/cust-anna$/);
    });

    await test.step('row clicks stay correct after scrolling a 1280x520 viewport', async () => {
      await page.setViewportSize({ width: 1280, height: 520 });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');

      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Max Mustermann3' }).first();
      await row.getByText('Max Mustermann3').click();
      await expectListPeekForRecord(page, 'cust-max', 'Max Mustermann3');
      await openListPeekInFull(page);
      await expect(page).toHaveURL(/\/customers\/cust-max$/);
    });

    // AUT-883 validation: the create entry of the customer list was 36px high on a phone (the vehicle list's is 44px).
    await test.step('create button is a 44px touch target inside the screen at 375 and 390', async () => {
      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
        await corePage.navigate('/customers');

        const box = (await corePage.createButton.first().boundingBox())!;
        expect(box.height, `${width}px create button height`).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width, `${width}px create button right edge`).toBeLessThanOrEqual(width);
      }
    });
  });

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    // Scenario 6 (AUT-957): default sort scrolls in blocks of 50 without page buttons; regression = page buttons or
    // second block never loads on a phone.
    test('infinite next block', async ({ page }, testInfo) => {
      const rows = Array.from({ length: 60 }, (_, index) =>
        createMockCustomer({
          id: `customer-infinite-${index}`,
          first_name: `Kunde`,
          last_name: `Block${String(1000 + index)}`,
          email: `kunde-${index}@example.at`,
        }),
      );
      const requests = await mockCursorList(page, { path: '/api/customers', rows });

      await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');
      await expect(page.locator('li[data-table-row="true"]').first()).toBeVisible();
      await expect(page.getByTestId('data-table-count')).toHaveText('60 Treffer');
      expect(Object.fromEntries(requests.list[0].searchParams)).toEqual({ pagination: 'cursor', limit: '50' });
      await expect(page.getByRole('combobox', { name: DE_COMMON.dataTable.rowsPerPageAria })).toHaveCount(0);

      const loadMore = page.getByRole('button', { name: DE_COMMON.dataTable.infinite.loadMore });
      await expect(loadMore).toBeVisible();
      expect((await loadMore.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page)).toBe(0);

      // The list renders only the rows near the viewport: keep scrolling, the page grows when the block arrives.
      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(requestedBlocks(requests).has('offset:50')).toBe(true);
        await expect(page.getByText('Kunde Block1059')).toBeAttached({ timeout: 500 });
      }).toPass();
      await testInfo.attach('customers-infinite-next-block-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  // AUT-1093: break-all splits the domain wherever the 375px line ends ("…auto.core.a/t").
  const shortEmail = 'qa@auto.core.at';
  const longEmail = `${'Werkstattannahme'.repeat(4)}@auto.core.at`;
  const contactPhone = '+43 660 7654321';

  async function showContactEmails(page: import('@playwright/test').Page) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockCustomer({
              id: 'cust-email-short',
              first_name: 'QA',
              last_name: 'Kontakt',
              email: shortEmail,
              phone: contactPhone,
            }),
            createMockCustomer({
              id: 'cust-email-long',
              first_name: 'Lange',
              last_name: 'Adresse',
              email: longEmail,
              phone: contactPhone,
            }),
          ]),
        ),
      });
    });
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');
  }

  test('WHEN the customer list is shown at 375px with an email such as qa@auto.core.at THEN the visible text does not split inside auto or core', async ({ page }, testInfo) => {
    await test.step('emails do not split inside auto or core at 1280, 375 and 390', async () => {
      const widths = [
        { width: 1280, height: 900, shot: 'customer-list-email-wrap-de-1280' },
        { width: 375, height: 812, shot: 'customer-list-email-wrap-de-375' },
        { width: 390, height: 844, shot: 'customer-list-email-wrap-de-390' },
      ] as const;

      for (const viewport of widths) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await showContactEmails(page);

        const shortRow = page.locator('[data-table-row="true"]').filter({ hasText: 'QA Kontakt' });
        const short = shortRow.getByText(shortEmail, { exact: true });
        await expect(short).toBeVisible();
        const shortLayout = await emailLayout(short);
        expect(shortLayout.broken, `${viewport.width}px splits a token in ${shortEmail}`).toEqual([]);
        expect(shortLayout.text, 'saved email is rendered unchanged').toBe(shortEmail);
        expect(shortLayout.lineCount, `${viewport.width}px wraps ${shortEmail}`).toBe(1);

        const longRow = page.locator('[data-table-row="true"]').filter({ hasText: 'Lange Adresse' });
        const long = longRow.getByText(longEmail, { exact: true });
        await expect(long).toBeVisible();
        const longLayout = await emailLayout(long);
        expect(longLayout.broken, `${viewport.width}px splits a token in the long address`).toEqual([]);
        expect(longLayout.text, 'saved email is rendered unchanged').toBe(longEmail);

        if (viewport.width < 768) {
          const tel = shortRow.locator('a[href^="tel:"]');
          await expect(tel).toHaveText(contactPhone);
          await expect(tel).toHaveAttribute('href', 'tel:+436607654321');
          const box = (await tel.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(43.5);
          expect(box.width).toBeGreaterThanOrEqual(43.5);
          expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
          const emailBox = (await long.boundingBox())!;
          expect(emailBox.x + emailBox.width).toBeLessThanOrEqual(viewport.width + 1);
        }

        await expect(short).toBeVisible();
        await testInfo.attach(viewport.shot, { body: await page.screenshot(), contentType: 'image/png' });
      }
    });

    await test.step('a truncated email at 375px keeps the full address on the title and tooltip, also at 1280', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await showContactEmails(page);

      const long = page.locator('[data-table-row="true"]').filter({ hasText: 'Lange Adresse' }).getByText(longEmail, { exact: true });
      await expect(long).toBeVisible();
      const layout = await emailLayout(long);
      expect(layout.lineCount, 'truncated address stays on one line').toBe(1);
      expect(layout.scrollWidth, 'address is truncated rather than fully expanded').toBeGreaterThan(layout.clientWidth);
      expect(layout.title, 'full address on title').toBe(longEmail);
      expect(layout.text, 'saved email is rendered unchanged').toBe(longEmail);
      await long.hover();
      const tip = page.getByRole('tooltip');
      await expect(tip).toHaveText(longEmail);
      await expect(async () => {
        expect(await tip.evaluate((node) => Number(getComputedStyle(node).opacity))).toBe(1);
      }).toPass();
      await expect(long).toBeVisible();
      await testInfo.attach('customer-list-email-truncated-title-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(long).toBeVisible();
      await expect(long).toHaveAttribute('title', longEmail);
      await long.hover();
      await expect(page.getByRole('tooltip')).toHaveText(longEmail);
      await testInfo.attach('customer-list-email-title-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});

type MockCustomer = ReturnType<typeof createMockCustomer>;

/**
 * List and capped-count share one source of truth, so every "N Treffer" counter matches its rows.
 * The hint request (`restricted=true` without search) and the filtered list count are the same URL: both answer `restricted.length`.
 */
async function mockCustomers(page: Page, active: MockCustomer[], restricted: MockCustomer[]) {
  const rowsFor = (url: URL) => {
    if (url.searchParams.get('search')) return [];
    return url.searchParams.get('restricted') === 'true' ? restricted : active;
  };
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), async (route) => {
    const count = rowsFor(new URL(route.request().url())).length;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count, isCapped: false }) });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    const data = rowsFor(new URL(route.request().url()));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(data)) });
  });
}

async function expectFilterClearOfToolbarActions(page: Page) {
  const filter = (await page.getByTestId('customer-restricted-filter').boundingBox())!;
  const actions = (await page.getByTestId('data-table-toolbar-actions').boundingBox())!;
  const separate =
    filter.x + filter.width <= actions.x || actions.x + actions.width <= filter.x || filter.y + filter.height <= actions.y || actions.y + actions.height <= filter.y;
  expect(separate, 'restricted filter overlaps the toolbar actions').toBe(true);
}

test.describe('Legacy-restricted customer filter (AUT-632)', () => {
  const activeCustomer = createMockCustomer({ id: 'cust-active', first_name: 'Aktiv', last_name: 'Kunde', email: 'aktiv@example.invalid', legacy_restricted_at: null });
  const restrictedCustomer = createMockCustomer({
    id: 'cust-restricted',
    first_name: 'Altbestand',
    last_name: 'Gesperrt',
    email: 'alt@example.invalid',
    legacy_restricted_at: '2026-11-01T00:00:00.000Z',
    legacy_restricted_reason: 'GDPR_INACTIVE_3Y',
  });

  test('WHEN default list loads THEN restricted customers are hidden with a hint; WHEN the Altbestand filter is toggled THEN exactly the restricted customers and a matching counter appear at 1280 and 375 px', async ({ page }, testInfo) => {
    await mockCustomers(page, [activeCustomer], [restrictedCustomer]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');

    await expect(page.getByText('Aktiv Kunde')).toBeVisible();
    await expect(page.getByText('Altbestand Gesperrt')).toBeHidden();
    await expect(page.getByTestId('customer-restricted-hidden-hint')).toHaveText('1 ausgeblendet');

    const filterBtn = page.getByTestId('customer-restricted-filter');
    await expect(filterBtn).toHaveText('Altbestand (DSGVO-eingeschränkt)');
    await expect(page.getByText('1 Treffer')).toBeVisible();
    await expectFilterClearOfToolbarActions(page);
    await testInfo.attach('customer-list-restricted-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await filterBtn.click();

    await expect(page).toHaveURL(/filter_restricted=true/);
    await expect(page.getByText('Altbestand Gesperrt')).toBeVisible();
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1);
    await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'Altbestand Gesperrt' }).getByText('Eingeschränkt')).toBeVisible();
    await expect(page.getByTestId('customer-restricted-hidden-hint')).toBeHidden();
    await expect(page.getByText('Aktiv Kunde')).toBeHidden();
    await expect(page.getByText('1 Treffer')).toBeVisible();
    await expectFilterClearOfToolbarActions(page);
    await testInfo.attach('customer-list-restricted-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.setViewportSize({ width: 375, height: 812 });
    const mobileBox = (await filterBtn.boundingBox())!;
    expect(mobileBox.height).toBeGreaterThanOrEqual(43.5);
    await expect(page.getByText('Altbestand Gesperrt')).toBeVisible();
    await expect(page.getByText('1 Treffer')).toBeVisible();
    expect(await pageOverflow(page), 'page is wider than 375px').toBeLessThanOrEqual(0);
    await testInfo.attach('customer-list-restricted-filter-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN no restricted customer exists THEN the filter button and hint are not shown', async ({ page }, testInfo) => {
    await mockCustomers(page, [activeCustomer], []);
    await page.setViewportSize({ width: 1280, height: 900 });
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');

    await expect(page.getByText('Aktiv Kunde')).toBeVisible();
    await expect(page.getByText('1 Treffer')).toBeVisible();
    await expect(page.getByTestId('customer-restricted-filter')).toHaveCount(0);
    await expect(page.getByTestId('customer-restricted-hidden-hint')).toHaveCount(0);
    await testInfo.attach('customer-list-no-restricted-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the active filter has no match THEN reset is offered and brings the full list back at 375 px', async ({ page }, testInfo) => {
    await mockCustomers(page, [activeCustomer], [restrictedCustomer, { ...restrictedCustomer, id: 'cust-restricted-2' }]);
    await page.setViewportSize({ width: 375, height: 812 });
    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate('/customers');

    await expect(page.getByTestId('customer-restricted-hidden-hint')).toHaveText('2 ausgeblendet');
    await page.getByTestId('customer-restricted-filter').click();
    await page.getByPlaceholder('Name, Telefon, Kennzeichen oder FIN…').fill('Nichtvorhanden');
    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await expect(reset).toBeVisible();
    await expect(page.getByText('0 Treffer')).toBeVisible();
    await testInfo.attach('customer-list-restricted-empty-reset-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await reset.click();
    await expect(page.getByText('Aktiv Kunde')).toBeVisible();
    await expect(page.getByText('1 Treffer')).toBeVisible();
    await expect(page).not.toHaveURL(/filter_restricted/);
    await expect(page.getByTestId('customer-restricted-hidden-hint')).toHaveText('2 ausgeblendet');
    await testInfo.attach('customer-list-restricted-reset-done-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Customer search placeholder (AUT-2373)', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
  ] as const) {
    test(`WHEN /customers is shown at ${viewport.width}px THEN the search placeholder is fully visible including FIN`, async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([createMockCustomer({ id: 'cust-a', first_name: 'Anna', last_name: 'Alpin' })])),
        });
      });
      await page.setViewportSize(viewport);
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');

      const search = page.getByPlaceholder('Name, Telefon, Kennzeichen oder FIN…');
      await expect(search).toBeVisible();
      const fits = await search.evaluate((el: HTMLInputElement) => {
        const style = getComputedStyle(el);
        const probe = document.createElement('span');
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.font};letter-spacing:${style.letterSpacing}`;
        probe.textContent = el.placeholder;
        document.body.appendChild(probe);
        const textWidth = probe.getBoundingClientRect().width;
        probe.remove();
        const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return { textWidth, inner };
      });
      expect(fits.inner, 'placeholder is wider than the field').toBeGreaterThanOrEqual(fits.textWidth);
      await testInfo.attach(`customer-search-placeholder-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
