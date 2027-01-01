import { test, expect } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockVehicle,
  createMockCustomerDetailResponse,
} from './utils/mock-factories';
import { mockErasureStatus } from './utils/mock-erasure-status';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_STATUS, DE_CONSENT_PURPOSE } from './helpers/de-enums';
import enEnums from '../../../locales/en/enums.json' with { type: 'json' };
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' };
import deNav from '../../../locales/de/nav.json' with { type: 'json' };
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import { heightOf } from './utils/height-of';
import { trackRequests } from './utils/settled-requests';
import { mockDetailPageSections } from './utils/detail-page-defaults';

test.beforeEach(async ({ page }) => {
  await mockDetailPageSections(page, '/customers/any');
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: { mechanics: [], bays: [] } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }));
  // The invoices tab loads the customer's ledger rows.
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables'), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25, totalCount: 0 } } }),
  );
  await mockNoLegacyDocuments(page);
});

/**
 * Blueprint Validation Suite — Customer Detail Page
 *
 * Tests cover:
 *   1. Detail page load with header (customer name, type badge, contact info card).
 *   2. Active Orders tab rendering with sales + workshop orders.
 *   3. Invoice History tab rendering.
 *   4. Vehicles tab rendering with clickable vehicle rows.
 *   5. Inline-edit save-on-blur for contact fields.
 *   6. Empty-state rendering when no orders/invoices/vehicles exist.
 *
 * All API calls are mocked so tests are deterministic and do not depend
 * on database seed state.
 */

const CUSTOMER_ID = 'cust-detail-001';
const editLabel = (field: string) => deCommon.contactValue.editContact.replace('{{field}}', field);

// AUT-883 validation: the display button is 44px, but the open editor shrank to the 36px default input height.
test.describe('Customer contact editor on a phone (AUT-883)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`${width}px: the open inline editor is a 44px touch target`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, phone: '+43 123 456 789' })),
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
        }),
      );
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByRole('button', { name: editLabel(DE_CUSTOMERS.detail.aria.phone) }).click();

      const editor = page.getByRole('textbox', { name: DE_CUSTOMERS.detail.aria.phone });
      await expect.poll(heightOf(editor)).toBeGreaterThanOrEqual(44);
    });
  }
});

// AUT-2470: the header links a phone only when it holds a digit; stored legacy values like "abc" stay plain text.
test.describe('Customer header tel: link (AUT-2470)', () => {
  const cases = [
    { phone: 'abc', href: null, name: 'invalid' },
    { phone: '+43 664 1234567', href: 'tel:+436641234567', name: 'valid-intl' },
    { phone: '0316 123456', href: 'tel:0316123456', name: 'valid-national' },
  ] as const;

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    for (const item of cases) {
      test(`${viewport.width}px: phone "${item.phone}" ${item.href ? 'renders a working tel: link' : 'renders no tel: link'}`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
        await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, phone: item.phone })),
          }),
        );
        await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
          }),
        );
        await page.goto(`/customers/${CUSTOMER_ID}`);

        await expect(page.getByText(item.phone, { exact: true })).toBeVisible();
        const telLinks = page.locator('a[href^="tel:"]');
        if (item.href) {
          await expect(telLinks).toHaveCount(1);
          await expect(telLinks).toHaveAttribute('href', item.href);
        } else {
          await expect(telLinks).toHaveCount(0);
        }
        await page.getByText(item.phone, { exact: true }).last().scrollIntoViewIfNeeded();
        await testInfo.attach(`customer-header-phone-${item.name}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
    }
  }
});

test.describe('Customer activity timeline (AUT-1039)', () => {
  const sampleItems = [
    {
      id: 'inv-1',
      type: 'invoice',
      occurred_at: '2026-11-20T10:00:00.000Z',
      title: 'RE-2026-0042',
      ref_id: 'inv-1',
      ref_link: '/sales/invoices/inv-1',
      summary: { status: 'FINALIZED', total_gross: 240 },
    },
    {
      id: 'cn-1',
      type: 'credit_note',
      occurred_at: '2026-11-19T14:00:00.000Z',
      title: 'GS-2026-0005',
      ref_id: 'cn-1',
      ref_link: '/finance/credit-notes/cn-1',
      summary: { status: 'FINALIZED', total_gross: 50, reason: 'Kulanz' },
    },
    {
      id: 'wo-1',
      type: 'workshop_order',
      occurred_at: '2026-11-18T09:00:00.000Z',
      title: 'WO-2026-0015',
      ref_id: 'wo-1',
      ref_link: '/workshop/orders/wo-1',
      summary: { status: 'INVOICED', vehicle: 'VW Golf (W-123AB)' },
    },
  ];

  test('AUT-2437: every Verlauf row is one link (click and keyboard), no "Eintrag öffnen"', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: sampleItems, meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    );

    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await expect(page.getByText('Eintrag öffnen')).toHaveCount(0);
      for (const item of sampleItems) {
        await expect(page.getByRole('link', { name: item.title })).toHaveAttribute('href', item.ref_link);
      }
      await testInfo.attach(`customer-activity-rows-linked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    }

    // Click on the row body (outside the title text) opens the entry.
    await page.goto(`/customers/${CUSTOMER_ID}`);
    const row = page.getByRole('listitem').filter({ hasText: 'RE-2026-0042' });
    const box = (await row.boundingBox())!;
    await page.mouse.click(box.x + box.width - 8, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-1$/);

    // Keyboard: focus the row link and press Enter.
    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.getByRole('link', { name: 'GS-2026-0005' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/finance\/credit-notes\/cn-1$/);
  });

  test('filters by Rechnungen chip and persists filter in URL', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) => {
      const url = new URL(route.request().url());
      const types = url.searchParams.get('types');
      const filtered = types
        ? sampleItems.filter((item) => types.split(',').includes(item.type))
        : sampleItems;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: filtered, meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      });
    });

    await test.step('Rechnungen chip filters the timeline and persists the filter in the URL (desktop)', async () => {
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await page.getByRole('button', { name: DE_CUSTOMERS.activity.filters.invoices }).click();

      await expect(page).toHaveURL(/types=invoice(%2C|,)credit_note/);
      await expect(page.getByText('RE-2026-0042')).toBeVisible();
      await expect(page.getByText('GS-2026-0005')).toBeVisible();
      await expect(page.getByText('WO-2026-0015')).not.toBeVisible();

      await testInfo.attach('customer-activity-invoices-filter-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('375px: filter chips and record links meet 44px tap target without horizontal overflow', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`/customers/${CUSTOMER_ID}`);
      const invoicesChip = page.getByRole('button', { name: DE_CUSTOMERS.activity.filters.invoices });
      await expect(invoicesChip).toBeVisible();
      await expect.poll(heightOf(invoicesChip)).toBeGreaterThanOrEqual(44);

      await expect(page.getByText('Eintrag öffnen')).toHaveCount(0);
      const openLink = page.getByRole('link', { name: 'RE-2026-0042' }).first();
      await expect.poll(heightOf(openLink)).toBeGreaterThanOrEqual(44);

      const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(hasHorizontalOverflow).toBe(false);

      await openLink.scrollIntoViewIfNeeded();
      await expect(invoicesChip).toBeInViewport();
      await expect(openLink).toBeInViewport();

      await testInfo.attach('customer-activity-mobile-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});

test.describe('Customer Notes (AUT-1040)', () => {
  test('Scenario 1, 2 & 3: no permanent Art 9 paragraph, pinned notes on top, and Notiz in Verlauf (desktop + 375px)', async ({ page }, testInfo) => {
    const notes = [
      {
        id: 'note-1',
        customer_id: CUSTOMER_ID,
        body: 'Wichtige Notiz für den Kunden',
        pinned: true,
        author_member_id: 'mem-1',
        author_role: 'SALES',
        retention_class: 'OPERATIONAL',
        retain_until: '2029-11-25T10:00:00.000Z',
        legal_hold: false,
        created_at: '2026-11-25T10:00:00.000Z',
        updated_at: '2026-11-25T10:00:00.000Z',
      },
      {
        id: 'note-2',
        customer_id: CUSTOMER_ID,
        body: 'Normale Notiz',
        pinned: false,
        author_member_id: 'mem-1',
        author_role: 'SALES',
        retention_class: 'OPERATIONAL',
        retain_until: '2029-11-25T10:00:00.000Z',
        legal_hold: false,
        created_at: '2026-11-25T11:00:00.000Z',
        updated_at: '2026-11-25T11:00:00.000Z',
      },
    ];

    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/notes`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: notes }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'note-1',
              type: 'customer_note',
              occurred_at: '2026-11-25T10:00:00.000Z',
              title: 'Wichtige Notiz für den Kunden',
              ref_id: 'note-1',
              ref_link: null,
              summary: { pinned: true, author_role: 'SALES', retention_class: 'OPERATIONAL' },
            },
          ],
          meta: { nextCursor: null, hasNextPage: false, limit: 25 },
        }),
      }),
    );

    await page.goto(`/customers/${CUSTOMER_ID}`);
    const notesCard = page.getByTestId('customer-notes-card');
    const legalHint = page.getByTestId('customer-note-legal-hint');
    const notesList = page.getByTestId('customer-notes-list');
    const notizChip = page.getByRole('button', { name: 'Notiz', exact: true });

    await expect(notesCard).toBeVisible();
    await expect(legalHint).toHaveCount(0);
    await expect(notesCard.getByText(DE_CUSTOMERS.notes.legalHint)).toHaveCount(0);
    const items = notesList.locator('li');
    await expect(items.first()).toHaveAttribute('data-pinned', 'true');
    await expect(items.nth(1)).toHaveAttribute('data-pinned', 'false');
    await expect(notizChip).toBeVisible();

    await notesCard.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(notesCard).toBeInViewport();
    await expect(notesList).toBeInViewport();
    await expect(items.first()).toBeInViewport();
    await expect(items.nth(1)).toBeInViewport();

    await testInfo.attach('customer-notes-pinned-no-paragraph-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(hasHorizontalOverflow).toBe(false);
    await notesCard.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await expect(notesCard).toBeInViewport();
    await expect(legalHint).toHaveCount(0);
    await expect(notesList).toBeInViewport();
    await expect(page.getByRole('button', { name: DE_CUSTOMERS.notes.addAction })).toBeInViewport();
    await expect(page.getByRole('button', { name: DE_CUSTOMERS.notes.editAction, exact: true }).first()).toBeInViewport();
    await expect(page.getByRole('button', { name: DE_CUSTOMERS.notes.deleteAction }).first()).toBeInViewport();
    await testInfo.attach('customer-notes-mobile-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 9: ACCOUNTING role hides notes card and Notiz filter chip', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'));
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          userId: 'user-acct',
          email: 'acct@example.com',
          tenantId: 'tenant-1',
          activeRole: 'ACCOUNTING',
          activeSiteId: 'site-1',
          defaultLocale: 'de',
          preferredLocale: null,
          customFieldsEnabled: false,
          memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
        }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    );

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await expect(page.getByText(DE_CUSTOMERS.detail.contactInformation)).toBeVisible();
    await expect(page.getByTestId('customer-notes-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Notiz', exact: true })).toHaveCount(0);

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByText(DE_CUSTOMERS.activity.empty)).toBeVisible();

    await testInfo.attach('customer-notes-accounting-hidden-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});

test.describe('Customer consent multi-LE (AUT-1103)', () => {
  const LE_1 = { id: 'le-1', name: 'Autohaus Nord GmbH' };
  const LE_2 = { id: 'le-2', name: 'Autohaus Süd GmbH' };
  const SITE_1 = { id: 'e2e-site-id', code: 'S1', name: 'Standort Nord', legalEntityId: LE_1.id, legalEntityName: LE_1.name };
  const SITE_2 = { id: 'site-2', code: 'S2', name: 'Standort Süd', legalEntityId: LE_2.id, legalEntityName: LE_2.name };

  function mockBaseCustomerRoutes(
    page: import('@playwright/test').Page,
    sites: Array<typeof SITE_1>,
    existingControllerIds: string[],
  ) {
    const detail = {
      ...createMockCustomerDetailResponse({
        id: CUSTOMER_ID,
        first_name: 'Maria',
        last_name: 'Huber',
        email: 'maria.huber@example.com',
      }),
      communication_controller_legal_entity_ids: existingControllerIds,
    };

    return Promise.all([
      page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sites) }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
        }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/notes`)), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      ),
    ]);
  }

  function mockMultiLeConsentEndpoints(
    page: import('@playwright/test').Page,
    requestedLeIds: string[],
    requestedHistoryLeIds?: string[],
  ) {
    return Promise.all([
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations`)), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ controllers: [] }) })),
      mockErasureStatus(page, CUSTOMER_ID),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`)), (route) => {
        const leId = new URL(route.request().url()).searchParams.get('controller_legal_entity_id');
        if (!leId) {
          return route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              statusCode: 400,
              code: 'COMMUNICATION_CONTROLLER_REQUIRED',
              message: 'controller_legal_entity_id is required when more than one legal entity is active.',
            }),
          });
        }
        requestedLeIds.push(leId);
        const leName = leId === LE_2.id ? LE_2.name : LE_1.name;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            customer_id: CUSTOMER_ID,
            controller_legal_entity_id: leId,
            controller_legal_entity_name: leName,
            revision: 1,
            processing_status: 'ACTIVE',
            preferences: [
              { channel: 'EMAIL', purpose: 'NEWSLETTER', effective_status: leId === LE_2.id ? 'GRANTED' : null, allowed: leId === LE_2.id, reason: 'MARKETING_PERMISSION_MISSING' },
            ],
          }),
        });
      }),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`)), (route) => {
        const leId = new URL(route.request().url()).searchParams.get('controller_legal_entity_id');
        if (!leId) {
          return route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              statusCode: 400,
              code: 'COMMUNICATION_CONTROLLER_REQUIRED',
              message: 'controller_legal_entity_id is required when more than one legal entity is active.',
            }),
          });
        }
        requestedHistoryLeIds?.push(leId);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: leId === LE_2.id
              ? [{ id: 'ev-2', channel: 'EMAIL', purpose: 'NEWSLETTER', status: 'GRANTED', sequence: 1, recorded_at: '2026-06-01T10:00:00.000Z', occurred_at: '2026-06-01T10:00:00.000Z', source: 'PROFILE', revoked_at: null }]
              : [],
            meta: { total: leId === LE_2.id ? 1 : 0, page: 1, pageSize: 25, pageCount: 1 },
          }),
        });
      }),
    ]);
  }

  test('Scenario 1: 2-LE tenant defaults to active site LE without selector when customer has no prior state', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const requestedLeIds: string[] = [];
    await mockBaseCustomerRoutes(page, [SITE_1, SITE_2], []);
    await mockMultiLeConsentEndpoints(page, requestedLeIds);

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);
    const heading = page.getByRole('heading', { name: DE_CUSTOMERS.consent.title });
    await expect(heading).toBeVisible();
    await expect(page.getByText(`${DE_CUSTOMERS.consent.controller}: ${LE_1.name}`)).toBeVisible();
    await expect(page.getByLabel(DE_CUSTOMERS.consent.controller)).toHaveCount(0);
    expect(requestedLeIds).toContain(LE_1.id);

    await testInfo.attach('consent-multi-le-default-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(heading).toBeVisible();
    await heading.scrollIntoViewIfNeeded();
    await testInfo.attach('consent-multi-le-default-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 3: 2-LE tenant shows compact selector when customer has state under 2 LEs and switches LE', async ({ page }, testInfo) => {
    const requestedLeIds: string[] = [];
    const requestedHistoryLeIds: string[] = [];
    await mockBaseCustomerRoutes(page, [SITE_1, SITE_2], [LE_1.id, LE_2.id]);
    await mockMultiLeConsentEndpoints(page, requestedLeIds, requestedHistoryLeIds);

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);
    const selector = page.getByRole('combobox', { name: DE_CUSTOMERS.consent.controller });
    await expect(selector).toBeVisible();
    await expect(selector).toContainText(LE_1.name);

    await selector.click();
    await page.getByRole('option', { name: LE_2.name }).click();
    await expect(selector).toContainText(LE_2.name);
    expect(requestedLeIds).toContain(LE_2.id);
    expect(requestedHistoryLeIds).toContain(LE_2.id);

    const historyTable = page
      .getByRole('table')
      .filter({ has: page.getByRole('columnheader', { name: DE_CUSTOMERS.consent.recorded }) });
    await expect(historyTable.getByText(DE_CONSENT_PURPOSE.NEWSLETTER, { exact: true })).toBeVisible();
    await expect(historyTable.getByText(DE_STATUS.GRANTED, { exact: true })).toBeVisible();

    await historyTable.scrollIntoViewIfNeeded();
    await testInfo.attach('consent-ambiguous-le-selector-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(selector).toBeVisible();
    await selector.scrollIntoViewIfNeeded();
    const box = await selector.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await testInfo.attach('consent-ambiguous-le-selector-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 6: consent 400 failure does not block switching to other customer detail tabs', async ({ page }, testInfo) => {
    await mockBaseCustomerRoutes(page, [SITE_1, SITE_2], []);
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations`)), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ controllers: [] }) }));
    await mockErasureStatus(page, CUSTOMER_ID);
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`)), (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'COMMUNICATION_CONTROLLER_REQUIRED',
          message: 'controller_legal_entity_id is required when more than one legal entity is active.',
        }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`)), (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'COMMUNICATION_CONTROLLER_REQUIRED',
          message: 'controller_legal_entity_id is required when more than one legal entity is active.',
        }),
      }),
    );

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);
    await expect(page.getByRole('button', { name: 'Erneut versuchen' }).first()).toBeVisible();

    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activity, exact: true }).click();
    await expect(page.getByText(DE_CUSTOMERS.activity.empty)).toBeVisible();

    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activeOrders, exact: true }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noActiveOrders)).toBeVisible();

    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.invoices, exact: true }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noRecentInvoices)).toBeVisible();

    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.vehicles, exact: true }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noVehiclesRegistered)).toBeVisible();

    await testInfo.attach('consent-error-tabs-still-switch-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    // useIsMobile swaps the desktop table for the mobile card after the resize;
    // wait for that swap so the empty-state text is not the detaching table cell.
    const vehiclesPanel = page.getByRole('tabpanel', { name: DE_CUSTOMERS.detail.tabs.vehicles, exact: true });
    await expect(vehiclesPanel.getByRole('table')).toHaveCount(0);
    const vehiclesEmpty = vehiclesPanel.getByText(DE_CUSTOMERS.detail.tables.noVehiclesRegistered);
    await expect(vehiclesEmpty).toBeVisible();
    await vehiclesEmpty.scrollIntoViewIfNeeded();
    await testInfo.attach('consent-error-tabs-still-switch-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Customer notes DSGVO hint behind an info icon (AUT-1113)', () => {
  async function mockNotesRoutes(page: import('@playwright/test').Page) {
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/notes`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    );
  }

  async function openNotesCard(page: import('@playwright/test').Page) {
    await mockNotesRoutes(page);
    await page.goto(`/customers/${CUSTOMER_ID}`);
    const notesCard = page.getByTestId('customer-notes-card');
    await expect(notesCard).toBeVisible();
    await notesCard.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    return notesCard;
  }

  test('WHEN the pointer is over the info icon THEN the full DE hint is visible and no paragraph remains', async ({ page }, testInfo) => {
    const notesCard = await openNotesCard(page);
    const icon = page.getByTestId('customer-note-privacy-info');

    await expect(notesCard.getByTestId('customer-note-legal-hint')).toHaveCount(0);
    await expect(icon).toBeVisible();
    // Anti-criterion: no native browser tooltip in the German UI.
    await expect(icon).not.toHaveAttribute('title');
    await expect(icon).toHaveAccessibleName(DE_CUSTOMERS.notes.privacyInfoAria);

    await icon.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toHaveText(DE_CUSTOMERS.notes.legalHint);
    await testInfo.attach('customer-notes-dsgvo-tooltip-hover-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Customer detail tab strip on phone (AUT-1110)', () => {
  test('WHEN customer detail is opened at 375 THEN the tab strip is at most two rows and every tab can be selected', async ({ page }, testInfo) => {
    const customer = createMockCustomerDetailResponse({ id: CUSTOMER_ID });
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/(activity|notes)`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'le-1', name: 'Demo GmbH', country_iso: 'AT', is_active: true }]) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations`)), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ controllers: [] }) }));
    await mockErasureStatus(page, CUSTOMER_ID);
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ customer_id: CUSTOMER_ID, controller_legal_entity_id: 'le-1', controller_legal_entity_name: 'Demo GmbH', revision: 1, processing_status: 'ACTIVE', preferences: [] }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 1 } }) }),
    );

    await page.setViewportSize({ width: PHONE_WIDTHS[0], height: 812 });
    await page.goto(`/customers/${CUSTOMER_ID}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const tabList = page.getByRole('tablist').first();
    await expect(tabList).toBeVisible();

    const rowCount = await tabList.evaluate((el) => {
      const tops = [...el.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) =>
        Math.round(tab.getBoundingClientRect().top),
      );
      return new Set(tops).size;
    });
    expect(rowCount, 'tab strip wraps to 3 or more rows at 375px').toBeLessThanOrEqual(2);

    const tabListBox = (await tabList.boundingBox())!;
    expect(tabListBox.x + tabListBox.width, 'tab strip exceeds 375px viewport').toBeLessThanOrEqual(375);

    for (const tabName of [
      DE_CUSTOMERS.detail.tabs.activity,
      DE_CUSTOMERS.detail.tabs.activeOrders,
      DE_CUSTOMERS.detail.tabs.invoices,
      DE_CUSTOMERS.detail.tabs.vehicles,
      DE_CUSTOMERS.consent.tab,
    ]) {
      const tab = tabList.getByRole('tab', { name: tabName, exact: true });
      await tab.scrollIntoViewIfNeeded();
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }

    await expectNoPageScroll(page);
    await testInfo.attach('customer-detail-tabs-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await tabList.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await expect(tabList).toBeVisible();
    await expect(tabList).toBeInViewport();
    await expectNoPageScroll(page);
    await testInfo.attach('customer-detail-tabs-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Customer detail Kontaktpräferenzen and Fahrzeuge on phone (AUT-1161)', () => {
  async function mockCustomerDetailForPhone(page: import('@playwright/test').Page) {
    const vehicle = createMockVehicle({
      id: 'veh-aut1161-1',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2022,
      plate: 'W-12345AB',
    });
    const detail = {
      ...createMockCustomerDetailResponse({
        id: CUSTOMER_ID,
        first_name: 'Maria',
        last_name: 'Huber',
        email: 'maria.huber@example.com',
        vehicles: [{ ...vehicle, vin: 'WVWZZZ1JZXW000001' }],
        vehicle_parties: [
          {
            id: 'party-aut1161-1',
            vehicle_id: vehicle.id,
            role: 'OWNER',
            valid_from: '2026-01-01',
            valid_to: null,
            source: 'MANUAL',
            is_active: true,
            vehicle: { id: vehicle.id, make: vehicle.make, model: vehicle.model, plate: vehicle.plate, vin: 'WVWZZZ1JZXW000001' },
          },
          {
            id: 'party-aut1756-ended',
            vehicle_id: 'veh-aut1756-ended',
            role: 'OWNER',
            valid_from: '2020-05-01',
            valid_to: '2026-12-06',
            source: 'MANUAL',
            is_active: false,
            vehicle: { id: 'veh-aut1756-ended', make: 'Audi', model: 'A4 Avant', plate: 'W-7741UA', vin: 'WAUZZZF40JUA00003' },
          },
        ],
      }),
      communication_controller_legal_entity_ids: ['le-1'],
    };

    await Promise.all([
      page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: 'le-1', legalEntityName: 'Demo GmbH' }]),
        }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/(activity|notes)`)), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }) }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations`)), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ controllers: [] }) })),
      mockErasureStatus(page, CUSTOMER_ID),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`)), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            customer_id: CUSTOMER_ID,
            controller_legal_entity_id: 'le-1',
            controller_legal_entity_name: 'Demo GmbH',
            revision: 2,
            processing_status: 'ACTIVE',
            preferences: [
              ...['PICKERL_REMINDER', 'SERVICE_REMINDER', 'REVIEW_REQUEST', 'SEASONAL_OFFERS', 'NEWSLETTER'].flatMap((purpose) =>
                ['EMAIL', 'SMS', 'PHONE'].map((channel) => {
                  const granted = purpose === 'PICKERL_REMINDER' && channel === 'EMAIL';
                  return {
                    channel,
                    purpose,
                    effective_status: granted ? 'GRANTED' : null,
                    allowed: granted,
                    reason: granted ? 'ALLOWED' : purpose === 'NEWSLETTER' && channel === 'EMAIL' ? 'CONTACT_WITHDRAWN' : 'MARKETING_PERMISSION_MISSING',
                  };
                }),
              ),
            ],
          }),
        }),
      ),
      page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`)), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: 'ev-1', channel: 'EMAIL', purpose: 'PICKERL_REMINDER', status: 'GRANTED', sequence: 1, recorded_at: '2026-06-01T10:00:00.000Z', occurred_at: '2026-06-01T10:00:00.000Z', source: 'PROFILE', revoked_at: null },
              { id: 'ev-2', channel: 'EMAIL', purpose: 'NEWSLETTER', status: 'REVOKED', sequence: 2, recorded_at: '2026-06-02T10:00:00.000Z', occurred_at: '2026-06-02T10:00:00.000Z', source: 'PROFILE', revoked_at: null },
            ],
            meta: { total: 2, page: 1, pageSize: 25, pageCount: 1 },
          }),
        }),
      ),
    ]);
  }

  async function expectNoInnerHorizontalScroll(panel: import('@playwright/test').Locator) {
    const overflowing = await panel.evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('*')]
        .filter((el) => el.getClientRects().length > 0 && /(auto|scroll)/.test(getComputedStyle(el).overflowX))
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute('role') ?? ''}]: ${el.scrollWidth} > ${el.clientWidth}`),
    );
    expect(overflowing, 'inner horizontal scroll containers inside tabpanel').toEqual([]);
  }

  async function expectWithinWidth(locator: import('@playwright/test').Locator, width: number) {
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }

  async function expectWithinViewport(
    locator: import('@playwright/test').Locator,
    width: number,
    height: number,
  ) {
    await expectWithinWidth(locator, width);
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(height);
  }

  for (const [language, copy, width] of [['de', DE_CUSTOMERS, 375], ['en', enCustomers, 375], ['de', DE_CUSTOMERS, 1280]] as const) {
    test(`WHEN Kontaktpräferenzen is opened at ${width} (${language}) THEN labels and states appear once, no Nein/Version/Rechtsträger repeats (AUT-2260, AUT-2447)`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language);
      await mockCustomerDetailForPhone(page);
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);

      const preferences = page.getByTestId('consent-preferences-matrix');
      await expect(preferences).toBeVisible();
      // 5 purposes x 3 channels: every label once, as header/row label.
      await expect(preferences.getByRole('row')).toHaveCount(6);
      await expect(preferences.getByRole('columnheader')).toHaveCount(4);
      await expect(preferences.getByRole('cell')).toHaveCount(15);
      await expect(preferences.getByText(copy.consent.purpose, { exact: true })).toHaveCount(1);
      await expect(preferences.getByText(copy.consent.no, { exact: true })).toHaveCount(0);
      await expect(preferences.getByRole('img', { name: copy.consent.yes })).toHaveCount(1);
      // Blocked cells are icons; the shared API reason is stated once, not in every cell.
      await expect(preferences.getByRole('img', { name: copy.consent.reasons.MARKETING_PERMISSION_MISSING })).toHaveCount(13);
      // A differing reason (withdrawn) is visible in its own cell.
      await expect(preferences.getByText(copy.consent.reasons.CONTACT_WITHDRAWN, { exact: true })).toHaveCount(1);
      await expect(page.getByTestId('consent-blocked-reasons')).toContainText(copy.consent.reasons.MARKETING_PERMISSION_MISSING);
      await expect(page.getByText(copy.consent.reasons.MARKETING_PERMISSION_MISSING, { exact: true })).toHaveCount(0);
      await expect(preferences.getByText(DE_STATUS.GRANTED, { exact: true })).toHaveCount(0);
      // No cell content spills out of its own cell (table-fixed would hide this from the outer width check).
      const spill = await preferences.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('th, td')]
          .filter((cell) => [...cell.querySelectorAll<HTMLElement>('*')].some((el) => {
            const a = el.getBoundingClientRect();
            const b = cell.getBoundingClientRect();
            return a.width > 0 && (a.left < b.left - 1 || a.right > b.right + 1);
          }) || cell.scrollWidth > cell.clientWidth + 1)
          .map((cell) => cell.textContent),
      );
      expect(spill, 'cell content outside its cell').toEqual([]);
      // Anti-criterion: no developer text on the tab.
      const panel = page.getByRole('tabpanel');
      await expect(panel.getByText(/Version/)).toHaveCount(0);
      await expect(panel.getByText(new RegExp(`${copy.consent.controller}:`))).toHaveCount(0);
      await expectWithinWidth(preferences, width);

      await preferences.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-consent-matrix-${language}-${width}`, {
        body: await preferences.screenshot(),
        contentType: 'image/png',
      });
      if (width !== 375) return;

      const history = page.getByTestId('consent-history-mobile-list');
      await expect(history.getByRole('listitem')).toHaveCount(2);
      await expect(history.getByText(copy.consent.status, { exact: true })).toHaveCount(1);
      await expect(history.getByText(copy.consent.recorded, { exact: true })).toHaveCount(1);
      await expect(history.getByText(`${copy.consent.status}:`)).toHaveCount(0);

      await preferences.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-consent-compact-labels-${language}-375`, {
        body: await preferences.screenshot(),
        contentType: 'image/png',
      });
      await history.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-consent-history-compact-labels-${language}-375`, {
        body: await history.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  const CONSENT_PURPOSES = ['PICKERL_REMINDER', 'SERVICE_REMINDER', 'REVIEW_REQUEST', 'SEASONAL_OFFERS', 'NEWSLETTER'] as const;

  for (const [language, copy, labels, width] of [
    ['de', DE_CUSTOMERS, DE_CONSENT_PURPOSE, 375],
    ['de', DE_CUSTOMERS, DE_CONSENT_PURPOSE, 1280],
    ['en', enCustomers, enEnums.consentPurpose, 375],
  ] as const) {
    test(`WHEN the consent dialog is opened at ${width} (${language}) THEN purposes show labels, no raw enum and nothing to type (AUT-2471)`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language);
      await mockCustomerDetailForPhone(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}/consent-texts`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            templateVersionId: '44444444-4444-4444-8444-444444444444',
            textVersion: '2026-1',
            texts: [{ purpose: 'PICKERL_REMINDER', channel: 'EMAIL', text: 'Ich stimme zu' }],
          }),
        }),
      );
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);

      await page.getByRole('button', { name: copy.consent.grantDialogTitle }).click();
      const dialog = page.getByRole('dialog');
      const rows = dialog.getByTestId('consent-grant-grid').locator('tbody th');
      await expect(rows).toHaveText(CONSENT_PURPOSES.map((purpose) => labels[purpose]));
      for (const purpose of CONSENT_PURPOSES) await expect(dialog.getByText(purpose, { exact: true })).toHaveCount(0);
      await expect(dialog.getByText(/Textversion|Text version|mkt-v1/)).toHaveCount(0);
      await expect(dialog.getByRole('textbox')).toHaveCount(0);
      await expectNoPageScroll(page);
      await testInfo.attach(`consent-dialog-purpose-labels-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('WHEN Kontaktpräferenzen is opened at 375, 390, and 1280 THEN Aktueller Stand is visible without inner scroll or page overflow', async ({ page }, testInfo) => {
    const requestsSettled = trackRequests(page);
    await mockCustomerDetailForPhone(page);

    await test.step('Kontaktpräferenzen at 375, 390 and 1280: Aktueller Stand is visible without inner scroll or page overflow', async () => {
      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 812 });
        await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);

        const panel = page.getByRole('tabpanel');
        await expect(panel.getByText(DE_CONSENT_PURPOSE.PICKERL_REMINDER).first()).toBeVisible();
        await expectNoInnerHorizontalScroll(panel);
        await expectNoPageScroll(page);

        const grantedLabel = panel.getByText(DE_STATUS.GRANTED).first();
        await expectWithinWidth(grantedLabel, width);

        await grantedLabel.scrollIntoViewIfNeeded();
        await testInfo.attach(`customer-consent-phone-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      const panel = page.getByRole('tabpanel');
      await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.purpose }).first()).toBeVisible();
      await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.recorded })).toBeVisible();
      await expectNoPageScroll(page);

      await testInfo.attach('customer-consent-desktop-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('Fahrzeuge at 375, 390 and 1280: FIN is visible without inner scroll or page overflow', async () => {
      // AUT-1756: no console, page or API errors on the Fahrzeuge tab. Shell calls this flow does not care about answer empty.
      for (const path of ['/api/saved-views', `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, '/api/finance/receivables/summary']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await ensureDefaultScopeContextHandshake(page);
      // The page of the step before must not report into this one.
      await requestsSettled();
      const errors = trackErrors(page);
      for (const width of PHONE_WIDTHS) {
        // Opening the page again cancels what the previous one still loads.
        await requestsSettled();
        await page.setViewportSize({ width, height: 812 });
        await page.goto(`/customers/${CUSTOMER_ID}?tab=vehicles`);

        const panel = page.getByRole('tabpanel');
        await expect(panel.getByText('Volkswagen Golf')).toBeVisible();
        await expectNoInnerHorizontalScroll(panel);
        await expectNoPageScroll(page);

        const vinValue = panel.getByText('WVWZZZ1JZXW000001');
        await expectWithinWidth(panel.getByText(new RegExp(DE_CUSTOMERS.detail.tables.vin)).first(), width);
        await expectWithinWidth(vinValue, width);
        await expectWithinWidth(panel.getByText('W-12345AB'), width);
        // AUT-1756: the VIN of an ended party (vehicle no longer linked) is shown, not "k. A.".
        await expect(panel.getByText('WAUZZZF40JUA00003')).toBeVisible();

        await vinValue.scrollIntoViewIfNeeded();
        await testInfo.attach(`customer-vehicles-ended-party-vin-phone-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      const panel = page.getByRole('tabpanel');
      const vehicleHeaders = [
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.makeModel }),
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.plate }),
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.vin }),
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.role }),
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.validity }),
        panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.partyStatus }),
      ];
      await vehicleHeaders[0].scrollIntoViewIfNeeded();
      for (const header of vehicleHeaders) {
        await expectWithinViewport(header, 1280, 800);
      }
      await expectNoPageScroll(page);

      await testInfo.attach('customer-vehicles-desktop-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors).toEqual([]);
    });
  });
});

// AUT-1766: phone and e-mail are links; editing starts only from the pencil button.
test.describe('Customer contact links (AUT-1766)', () => {
  for (const width of [375]) {
    test(`${width}px: phone is a tel: link, a click opens no editor, only the pencil edits (≥44px at 375)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await ensureDefaultScopeContextHandshake(page);
      // Shell calls this flow does not care about answer empty, so the error check only sees real failures.
      for (const path of ['/api/me/sites', '/api/saved-views', `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, `/api/customers/${CUSTOMER_ID}/notes`, '/api/finance/receivables/summary']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.setViewportSize({ width, height: 844 });
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockCustomerDetailResponse({ id: CUSTOMER_ID, phone: '+43 660 1234567', email: 'steiner@example.com' }),
          ),
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
        }),
      );
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const phone = page.locator('a[href^="tel:"]');
      await expect(phone).toHaveAttribute('href', 'tel:+436601234567');
      await expect(page.locator('a[href^="mailto:"]')).toHaveAttribute('href', 'mailto:steiner@example.com');

      await phone.evaluate((el) => el.addEventListener('click', (event) => event.preventDefault()));
      await phone.click();
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.detail.aria.phone })).toHaveCount(0);

      const pencil = page.getByRole('button', { name: editLabel(DE_CUSTOMERS.detail.aria.phone) });
      if (width === 375) await expect.poll(heightOf(pencil)).toBeGreaterThanOrEqual(44);

      await testInfo.attach(`customer-contact-links-de-${width}`, {
        body: await page.locator('a[href^="tel:"]').locator('xpath=ancestor::div[contains(@class,"space-y-4")][1]').screenshot(),
        contentType: 'image/png',
      });

      await pencil.click();
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.detail.aria.phone })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.detail.aria.phone })).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
});

// AUT-4905: a second number with kind and note, added in the dialog on a phone.
test('WHEN a work number is added at 375px THEN the dialog fits the screen and the customer shows both numbers', async ({ page }, testInfo) => {
  const copy = deCommon.customerPhones;
  const mobile = { phone: '+43 660 1234567', kind: null, note: null };
  const work = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' };
  let numbers: object[] = [mobile];
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      numbers = (route.request().postDataJSON() as { phone_numbers: object[] }).phone_numbers;
    }
    return route.fulfill({
      json: { ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, phone: mobile.phone }), phone_numbers: numbers },
    });
  });
  await page.goto(`/customers/${CUSTOMER_ID}`);

  await page.getByRole('button', { name: DE_CUSTOMERS.phones.action }).click();
  const dialog = page.getByRole('dialog', { name: DE_CUSTOMERS.phones.title });
  await dialog.getByRole('button', { name: copy.add }).click();
  const row = dialog.getByRole('group', { name: copy.numberN.replace('{{n}}', '2') });
  await row.getByLabel(copy.number, { exact: true }).fill(work.phone);
  await row.getByLabel(copy.kindLabel, { exact: true }).selectOption('WORK');
  await row.getByLabel(copy.note, { exact: true }).fill(work.note);
  await expect.poll(heightOf(row.getByRole('button', { name: copy.remove }))).toBeGreaterThanOrEqual(44);
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expectNoPageScroll(page);
  await testInfo.attach('customer-phones-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await dialog.getByRole('button', { name: deCommon.actions.save }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('customer-further-phones')).toContainText(work.phone);
  expect(numbers).toEqual([mobile, work]);
});

test.describe('Customer detail header action hierarchy (AUT-2482)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`WHEN customer detail is opened at ${width} THEN Werkstattauftrag is primary and Kundenauftrag and Kostenvoranschlag are secondary`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID })) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }) }),
      );
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const primary = page.getByRole('button', { name: DE_CUSTOMERS.detail.startService, exact: true });
      const salesOrder = page.getByRole('link', { name: DE_CUSTOMERS.detail.newSalesOrder, exact: true });
      const estimate = page.getByRole('button', { name: DE_CUSTOMERS.detail.newEstimate, exact: true });
      await expect(primary).toBeVisible();
      await expect(salesOrder).toBeVisible();
      await expect(estimate).toBeVisible();
      await expect(primary).toHaveClass(/bg-primary/);
      await expect(salesOrder).toHaveClass(/bg-secondary/);
      await expect(estimate).toHaveClass(/bg-secondary/);
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-header-actions-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN Werkstattauftrag is clicked and Strg+K is opened THEN the service flow opens and the palette offers the customer actions', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID })) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    );
    await page.goto(`/customers/${CUSTOMER_ID}`);

    await expect(page.getByRole('button', { name: DE_CUSTOMERS.detail.startService, exact: true })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    const paletteInput = page.getByPlaceholder(deNav.globalSearch.placeholder);
    await expect(paletteInput).toBeVisible();
    await paletteInput.fill(DE_CUSTOMERS.detail.startService);
    await expect(page.locator('[role="option"][data-action-id="customer.startService"]')).toBeVisible();
    await paletteInput.fill(DE_CUSTOMERS.detail.newSalesOrder);
    await expect(page.locator('[role="option"][data-action-id="customer.newSalesOrder"]')).toBeVisible();
    await testInfo.attach('customer-header-palette-actions-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: DE_CUSTOMERS.detail.startService, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await testInfo.attach('customer-header-start-service-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
