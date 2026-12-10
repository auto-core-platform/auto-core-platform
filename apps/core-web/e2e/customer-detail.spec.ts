import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockVehicle,
  createMockCustomerDetailResponse,
} from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { DE_STATUS, DE_CONSENT_PURPOSE } from './helpers/de-enums';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' };
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout';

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

test.describe('Blueprint: Customer Detail Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/notes`)), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
  });

  test('renders customer header with name, type badge, and contact info card', async ({
    page,
  }) => {
    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      type: 'PRIVATE',
      email: 'jane.smith@example.com',
      phone: '+43 123 456 789',
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Header shows the customer name
    await expect(page.getByRole('heading', { name: 'Jane Smith' })).toBeVisible();

    // Contact Information card is visible
    await expect(page.getByText(DE_CUSTOMERS.detail.contactInformation)).toBeVisible();

    // Email and phone rendered
    await expect(page.getByText('jane.smith@example.com')).toBeVisible();
    await expect(page.getByText('+43 123 456 789')).toBeVisible();
  });

  test('renders company customer with company badge', async ({ page }) => {
    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      type: 'COMPANY',
      company_name: 'Acme Motors GmbH',
      first_name: 'Max',
      last_name: 'Mustermann',
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Company name in heading
    await expect(page.getByRole('heading', { name: 'Acme Motors GmbH' })).toBeVisible();

    // Company badge visible (exact match to avoid hitting "Company Name" label)
    await expect(page.getByText(DE_CUSTOMERS.detail.companyBadge, { exact: true })).toBeVisible();
  });

  test('renders Active Orders tab with sales and workshop orders', async ({ page }) => {
    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      sales_orders: [
        {
          id: 'so-1',
          order_number: 'SO-2026-0042',
          status: 'CONFIRMED',
          total_amount: '250.00',
          createdAt: '2026-04-10T10:00:00Z',
        },
      ],
      workshop_orders: [
        {
          id: 'ws-1',
          order_number: 'WO-2026-0015',
          status: 'IN_PROGRESS',
          createdAt: '2026-04-12T14:00:00Z',
          tasks: [
            {
              lineItems: [{ quantity: 2, unitPrice: 50 }],
            },
          ],
        },
      ],
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Switch to Active Orders tab
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activeOrders }).click();

    // Verify both orders render
    await expect(page.getByText('SO-2026-0042')).toBeVisible();
    await expect(page.getByText('WO-2026-0015')).toBeVisible();

    // Type column shows Sales and Service
    await expect(page.getByRole('cell', { name: DE_CUSTOMERS.detail.orderTypes.sales })).toBeVisible();
    await expect(page.getByRole('cell', { name: DE_CUSTOMERS.detail.orderTypes.service })).toBeVisible();
  });

  test('renders Invoice History tab with invoice rows', async ({ page }) => {
    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      invoices: [
        {
          id: 'inv-1',
          invoice_number: 'RE-2026-0008',
          status: 'PAID',
          date: '2026-03-15T00:00:00Z',
          total_gross: '1250.00',
        },
      ],
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Switch to Invoice History tab
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.invoices }).click();

    // Invoice row visible
    await expect(page.getByText('RE-2026-0008')).toBeVisible();
  });

  test('renders Vehicles tab with vehicle rows', async ({ page }) => {
    const vehicle = createMockVehicle({
      id: 'veh-detail-1',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2022,
      plate: 'W-12345',
    });

    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      vehicles: [{ ...vehicle, vin: 'WVWZZZ1JZXW000001' }],
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Switch to Vehicles tab
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.vehicles }).click();

    // Vehicle data visible
    await expect(page.getByText('Volkswagen')).toBeVisible();
    await expect(page.getByText('Golf')).toBeVisible();
    await expect(page.getByText('W-12345')).toBeVisible();
    await expect(page.getByText('WVWZZZ1JZXW000001')).toBeVisible();
  });

  test('renders vehicle parties by role on the Vehicles tab', async ({ page }) => {
    const owned = createMockVehicle({ id: 'veh-owner-1', make: 'Skoda', model: 'Octavia', year: 2021, plate: 'W-OWNER1' });
    const formerly = createMockVehicle({ id: 'veh-prev-1', make: 'Opel', model: 'Corsa', year: 2015, plate: 'W-PREV1' });

    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      vehicle_parties: [
        {
          id: 'party-owner-1',
          vehicle_id: owned.id,
          role: 'OWNER',
          valid_from: '2026-01-01',
          valid_to: null,
          source: 'MANUAL',
          is_active: true,
          vehicle: { id: owned.id, make: owned.make, model: owned.model, plate: owned.plate },
        },
        {
          id: 'party-prev-1',
          vehicle_id: formerly.id,
          role: 'PREVIOUS_OWNER',
          valid_from: '2020-01-01',
          valid_to: '2024-12-31',
          source: 'LEGACY_IMPORT',
          is_active: false,
          vehicle: { id: formerly.id, make: formerly.make, model: formerly.model, plate: formerly.plate },
        },
      ],
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.vehicles }).click();

    const tabPanel = page.getByRole('tabpanel');
    await expect(tabPanel.getByText('Skoda Octavia')).toBeVisible();
    await expect(tabPanel.getByText('Halter')).toBeVisible();
    await expect(tabPanel.getByText('Opel Corsa')).toBeVisible();
    await expect(tabPanel.getByText('Altbesitzer')).toBeVisible();
    await expect(tabPanel.getByText('Beendet')).toBeVisible();
  });

  test('renders empty states for all tabs when customer has no orders/invoices/vehicles', async ({
    page,
  }) => {
    const detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'New',
      last_name: 'Customer',
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      vehicles: [],
    });

    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Verlauf tab (default) — empty state
    await expect(page.getByText(DE_CUSTOMERS.activity.empty)).toBeVisible();

    // Active Orders tab — empty state
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activeOrders }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noActiveOrders)).toBeVisible();

    // Invoice History tab — empty state
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.invoices }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noRecentInvoices)).toBeVisible();

    // Vehicles tab — empty state
    await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.vehicles }).click();
    await expect(page.getByText(DE_CUSTOMERS.detail.tables.noVehiclesRegistered)).toBeVisible();
  });

  test('inline edit triggers PATCH to /api/customers/:id on blur', async ({ page }) => {
    let detail = createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      email: 'old@example.com',
    });

    // Mock GET — detail load
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
      const method = route.request().method();
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(detail),
        });
      } else if (method === 'PATCH') {
        // Return the updated customer
        const patchBody = route.request().postDataJSON();
        detail = { ...detail, ...patchBody };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(detail),
        });
      } else {
        await route.continue();
      }
    });

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await page.waitForLoadState('networkidle');

    // Click the displayed email text to enter editing mode.
    // InlineEdit renders a <button> wrapping the display value; the aria-labelled
    // <input> only appears after clicking.
    await page.getByRole('button', { name: editLabel(DE_CUSTOMERS.detail.aria.email) }).click();

    // The InlineEdit now shows an <Input> with aria-label="Customer email"
    const input = page.getByLabel(DE_CUSTOMERS.detail.aria.email);
    await expect(input).toBeVisible();
    // InlineEdit focuses the input and places the caret in a requestAnimationFrame after it mounts.
    // Wait for that focus: otherwise the deferred caret placement can collapse fill()'s selection and
    // the new value is appended to the old one (old@example.comnew.email@example.com).
    await expect(input).toBeFocused();

    // Set up response listener BEFORE changing the value (listener-first pattern)
    const patchPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/customers/${CUSTOMER_ID}`) &&
        res.request().method() === 'PATCH',
    );

    await input.fill('new.email@example.com');

    // Blur to trigger save-on-blur → PATCH
    await input.blur();

    // PATCH should fire
    const response = await patchPromise;
    expect(response.status()).toBe(200);

    // Verify the request payload contained the updated email field
    const requestBody = response.request().postDataJSON() as Record<string, unknown>;
    expect(requestBody).toMatchObject({ email: 'new.email@example.com' });

    // Verify the UI reflects the saved value
    await expect(page.getByText('new.email@example.com')).toBeVisible();
  });
});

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
      expect((await editor.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    });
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

  test('opens Verlauf tab by default with items newest first', async ({ page }, testInfo) => {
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

    await page.goto(`/customers/${CUSTOMER_ID}`);
    await expect(page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activity, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('RE-2026-0042')).toBeVisible();
    await expect(page.getByText('WO-2026-0015')).toBeVisible();

    await testInfo.attach('customer-activity-default-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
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

  test('375px: filter chips and record links meet 44px tap target without horizontal overflow', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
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

    await page.goto(`/customers/${CUSTOMER_ID}`);
    const invoicesChip = page.getByRole('button', { name: DE_CUSTOMERS.activity.filters.invoices });
    await expect(invoicesChip).toBeVisible();
    expect((await invoicesChip.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    const openLink = page.getByRole('link', { name: DE_CUSTOMERS.activity.openRecord }).first();
    expect((await openLink.boundingBox())!.height).toBeGreaterThanOrEqual(44);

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
    await expect(page.getByRole('button', { name: DE_CUSTOMERS.notes.editAction }).first()).toBeInViewport();
    await expect(page.getByRole('button', { name: DE_CUSTOMERS.notes.deleteAction }).first()).toBeInViewport();
    await testInfo.attach('customer-notes-mobile-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 3 (EN): no permanent Art 9 GDPR paragraph on open note field', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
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

    await page.goto(`/customers/${CUSTOMER_ID}`);
    const notesCard = page.getByTestId('customer-notes-card');
    const legalHint = page.getByTestId('customer-note-legal-hint');
    await expect(notesCard).toBeVisible();
    await expect(legalHint).toHaveCount(0);
    await expect(notesCard.getByText(enCustomers.notes.legalHint)).toHaveCount(0);
    await notesCard.evaluate((el) => el.scrollIntoView({ block: 'center' }));

    await testInfo.attach('customer-notes-no-paragraph-en-desktop', {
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
              { channel: 'EMAIL', purpose: 'NEWSLETTER', effective_status: leId === LE_2.id ? 'GRANTED' : null, allowed: leId === LE_2.id, reason: 'CONSENT' },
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

  test('Scenario 1: 2-LE tenant defaults to active site LE without selector when customer has no prior state', async ({ page }, testInfo) => {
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

  test('Scenario 2: 2-LE tenant uses single existing state LE when it differs from active site LE', async ({ page }, testInfo) => {
    const requestedLeIds: string[] = [];
    await mockBaseCustomerRoutes(page, [SITE_1, SITE_2], [LE_2.id]);
    await mockMultiLeConsentEndpoints(page, requestedLeIds);

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);
    const heading = page.getByRole('heading', { name: DE_CUSTOMERS.consent.title });
    await expect(heading).toBeVisible();
    await expect(page.getByRole('combobox', { name: DE_CUSTOMERS.consent.controller })).toContainText(LE_2.name);
    expect(requestedLeIds[0]).toBe(LE_2.id);

    await testInfo.attach('consent-single-existing-le-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(heading).toBeVisible();
    await heading.scrollIntoViewIfNeeded();
    await testInfo.attach('consent-single-existing-le-de-375', {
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

  test('Scenario 5: 1-LE tenant loads preferences and history without selector', async ({ page }, testInfo) => {
    const requestedLeIds: string[] = [];
    await mockBaseCustomerRoutes(page, [SITE_1], []);
    await mockMultiLeConsentEndpoints(page, requestedLeIds);

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);
    const heading = page.getByRole('heading', { name: DE_CUSTOMERS.consent.title });
    await expect(heading).toBeVisible();
    await expect(page.getByRole('combobox', { name: DE_CUSTOMERS.consent.controller })).toHaveCount(0);

    await testInfo.attach('consent-single-le-no-selector-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(heading).toBeVisible();
    await heading.scrollIntoViewIfNeeded();
    await testInfo.attach('consent-single-le-no-selector-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 6: consent 400 failure does not block switching to other customer detail tabs', async ({ page }, testInfo) => {
    await mockBaseCustomerRoutes(page, [SITE_1, SITE_2], []);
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
    const vehiclesEmpty = page.getByText(DE_CUSTOMERS.detail.tables.noVehiclesRegistered);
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

  test('WHEN the info icon is focused via Tab THEN the tooltip is visible and linked with aria-describedby', async ({ page }, testInfo) => {
    await openNotesCard(page);
    const icon = page.getByTestId('customer-note-privacy-info');
    const tooltip = page.getByRole('tooltip');

    // While the detail page is still settling, the first focus can be lost or its tooltip closed again
    // (flaky in CI). Blur and focus again until the tooltip stays open; a tooltip that never opens on
    // focus still fails here.
    await expect(async () => {
      await icon.blur();
      await icon.focus();
      await expect(icon).toBeFocused({ timeout: 1_000 });
      await expect(tooltip).toHaveText(DE_CUSTOMERS.notes.legalHint, { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    await expect(icon).toHaveAttribute('aria-describedby', await tooltip.getAttribute('id'));
    await testInfo.attach('customer-notes-dsgvo-tooltip-focus-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  });

  test.describe('375px touch', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });

    test('WHEN the user taps the info icon THEN the popover is unclipped on a >=44px target and tap-outside closes it', async ({ page }, testInfo) => {
      const notesCard = await openNotesCard(page);
      const icon = page.getByTestId('customer-note-privacy-info');
      const popover = page.getByRole('dialog');

      const iconBox = (await icon.boundingBox())!;
      expect(iconBox.width, 'info icon touch width at 375px').toBeGreaterThanOrEqual(44);
      expect(iconBox.height, 'info icon touch height at 375px').toBeGreaterThanOrEqual(44);

      await icon.tap();
      await expect(popover).toHaveText(DE_CUSTOMERS.notes.legalHint);

      const tipBox = (await popover.boundingBox())!;
      expect(tipBox.x, 'popover left edge').toBeGreaterThanOrEqual(0);
      expect(tipBox.y, 'popover top edge').toBeGreaterThanOrEqual(0);
      expect(tipBox.x + tipBox.width, 'popover right edge past 375px').toBeLessThanOrEqual(375);
      expect(tipBox.y + tipBox.height, 'popover bottom edge').toBeLessThanOrEqual(812);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), 'horizontal overflow').toBe(false);
      await testInfo.attach('customer-notes-dsgvo-tooltip-tap-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await notesCard.getByRole('heading', { level: 2 }).tap();
      await expect(popover).toHaveCount(0);
    });
  });

  test('WHEN locale is en THEN the icon label and tooltip are in English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
    const notesCard = await openNotesCard(page);
    const icon = page.getByTestId('customer-note-privacy-info');

    await expect(notesCard.getByTestId('customer-note-legal-hint')).toHaveCount(0);
    await expect(icon).toHaveAccessibleName(enCustomers.notes.privacyInfoAria);

    await icon.focus();
    await expect(page.getByRole('tooltip')).toHaveText(enCustomers.notes.legalHint);
    await testInfo.attach('customer-notes-dsgvo-tooltip-focus-en-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('AUT-1114: Invoice detail loading skeleton & transition without empty gap', () => {
  const INVOICE_ID = 'inv-aut-1114';
  // The route skeleton can be in the DOM twice for a moment, and that is expected. While the
  // sales/finance locale bundle loads, LazyNamespaceLayout renders a DetailSkeleton, and React
  // commits it. When the bundle is ready, the lazy page chunk suspends. The route Suspense boundary
  // then hides the committed skeleton with display: none and shows its own DetailSkeleton fallback.
  // The user and the accessibility tree see only one, so the tests check the visible one.
  const ROUTE_SKELETON_SELECTOR = '#main-content [role="status"][aria-busy="true"]';

  const sampleInvoice = {
    id: INVOICE_ID,
    status: 'ISSUED',
    invoice_number: 'RE-2026-0042',
    date: '2026-11-20T00:00:00.000Z',
    due_date: '2026-12-04T00:00:00.000Z',
    total_net: '200.00',
    total_tax: '40.00',
    total_gross: '240.00',
    tax_mode: 'STANDARD',
    workshop_order_id: null,
    customer: {
      id: CUSTOMER_ID,
      type: 'PRIVATE',
      first_name: 'Jane',
      last_name: 'Smith',
      company_name: null,
      email: 'jane@example.com',
      phone: null,
    },
    items: [],
  };

  async function mockCustomerWithInvoiceActivity(page: import('@playwright/test').Page) {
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
        body: JSON.stringify({
          data: [
            {
              id: INVOICE_ID,
              type: 'invoice',
              occurred_at: '2026-11-20T10:00:00.000Z',
              title: 'RE-2026-0042',
              ref_id: INVOICE_ID,
              ref_link: `/sales/invoices/${INVOICE_ID}`,
              summary: { status: 'ISSUED', total_gross: 240 },
            },
          ],
          meta: { nextCursor: null, hasNextPage: false, limit: 25 },
        }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}/notes`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
  }

  test('Scenarios 1, 3, 4 & 5: clicking Eintrag öffnen shows DetailSkeleton immediately without empty/opacity-0 gap, fits 375px, then renders invoice', async ({ page }, testInfo) => {
    await mockCustomerWithInvoiceActivity(page);

    let releaseInvoice!: () => void;
    const invoiceGate = new Promise<void>((resolve) => {
      releaseInvoice = resolve;
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), async (route) => {
      await invoiceGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sampleInvoice),
      });
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          originalInvoiceId: INVOICE_ID,
          coverageStatus: 'NONE',
          creditedGross: '0.00',
          remainingGross: '240.00',
          creditNotes: [],
        }),
      }),
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/customers/${CUSTOMER_ID}`);
    const openLink = page.getByRole('link', { name: DE_CUSTOMERS.activity.openRecord }).first();
    await expect(openLink).toBeVisible();

    // Sample #main-content across animation frames during route transition to prove no empty/opacity-0 frame.
    await page.evaluate(() => {
      const win = window as unknown as { __aut1114BadFrames?: number; __aut1114Sampling?: boolean };
      win.__aut1114BadFrames = 0;
      win.__aut1114Sampling = true;
      const sample = () => {
        const main = document.querySelector('#main-content');
        if (main) {
          const breadcrumb = main.querySelector('nav[aria-label="Breadcrumb"]');
          const hiddenWrapper = main.querySelector('[style*="opacity: 0"]');
          const hasVisibleContent =
            main.querySelector('[role="status"][aria-busy="true"]') !== null ||
            main.querySelector('h1') !== null;
          if (breadcrumb && (hiddenWrapper !== null || !hasVisibleContent)) {
            win.__aut1114BadFrames = (win.__aut1114BadFrames ?? 0) + 1;
          }
        }
        if (win.__aut1114Sampling) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    await openLink.click();
    await expect(page).toHaveURL(new RegExp(`/sales/invoices/${INVOICE_ID}`));

    const skeleton = page.locator(ROUTE_SKELETON_SELECTOR);
    const visibleSkeleton = skeleton.filter({ visible: true });
    await expect(visibleSkeleton).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
    await expect(page.getByText('Auto Core wird geladen…')).not.toBeVisible();

    await testInfo.attach('aut-1114-invoice-detail-skeleton-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(visibleSkeleton).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await testInfo.attach('aut-1114-invoice-detail-skeleton-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    releaseInvoice();

    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0042' })).toBeVisible();
    await expect(skeleton).toHaveCount(0);

    const badFrames = await page.evaluate(() => {
      const win = window as unknown as { __aut1114BadFrames?: number; __aut1114Sampling?: boolean };
      win.__aut1114Sampling = false;
      return win.__aut1114BadFrames ?? 0;
    });
    expect(badFrames).toBe(0);

    await testInfo.attach('aut-1114-invoice-detail-loaded-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('Scenario 2: delayed invoice chunk shows DetailSkeleton fallback, never PageLoader', async ({ page }, testInfo) => {
    let releaseChunk!: () => void;
    const chunkGate = new Promise<void>((resolve) => {
      releaseChunk = resolve;
    });

    await page.route(/\/assets\/InvoiceDetailPage-.*\.js$/, async (route) => {
      await chunkGate;
      await route.continue();
    });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleInvoice) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/credit-notes`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          originalInvoiceId: INVOICE_ID,
          coverageStatus: 'NONE',
          creditedGross: '0.00',
          remainingGross: '240.00',
          creditNotes: [],
        }),
      }),
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/sales/invoices/${INVOICE_ID}`);

    const skeleton = page.locator(ROUTE_SKELETON_SELECTOR).filter({ visible: true });
    await expect(skeleton).toBeVisible();
    await expect(page.getByText('Auto Core wird geladen…')).not.toBeVisible();

    await testInfo.attach('aut-1114-invoice-chunk-fallback-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    releaseChunk();
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0042' })).toBeVisible();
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
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ email_opt_in: false, sms_opt_in: false, phone_opt_in: false, post_opt_in: false, whatsapp_opt_in: false }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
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
            vehicle: { id: vehicle.id, make: vehicle.make, model: vehicle.model, plate: vehicle.plate },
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
              { channel: 'EMAIL', purpose: 'PICKERL_REMINDER', effective_status: 'GRANTED', allowed: true, reason: 'CONSENT' },
              { channel: 'EMAIL', purpose: 'NEWSLETTER', effective_status: 'REVOKED', allowed: false, reason: 'CONSENT' },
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
            ],
            meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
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

  test('WHEN Kontaktpräferenzen is opened at 375, 390, and 1280 THEN Aktueller Stand is visible without inner scroll or page overflow', async ({ page }, testInfo) => {
    await mockCustomerDetailForPhone(page);

    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`);

      const panel = page.getByRole('tabpanel');
      await expect(panel.getByText(DE_CONSENT_PURPOSE.PICKERL_REMINDER).first()).toBeVisible();
      await expectNoInnerHorizontalScroll(panel);
      await expectNoPageScroll(page);

      const statusLabel = panel.getByText(new RegExp(DE_CUSTOMERS.consent.status)).first();
      await expectWithinWidth(statusLabel, width);
      await expectWithinWidth(panel.getByText(DE_STATUS.GRANTED).first(), width);
      await expectWithinWidth(panel.getByText(DE_STATUS.REVOKED).first(), width);

      await statusLabel.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-consent-phone-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.channel }).first()).toBeVisible();
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.purpose }).first()).toBeVisible();
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.status }).first()).toBeVisible();
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.allowed })).toBeVisible();
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.consent.recorded })).toBeVisible();
    await expectNoPageScroll(page);

    await testInfo.attach('customer-consent-desktop-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN Fahrzeuge is opened at 375, 390, and 1280 THEN FIN is visible without inner scroll or page overflow', async ({ page }, testInfo) => {
    await mockCustomerDetailForPhone(page);

    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/customers/${CUSTOMER_ID}?tab=vehicles`);

      const panel = page.getByRole('tabpanel');
      await expect(panel.getByText('Volkswagen Golf')).toBeVisible();
      await expectNoInnerHorizontalScroll(panel);
      await expectNoPageScroll(page);

      const vinValue = panel.getByText('WVWZZZ1JZXW000001');
      await expectWithinWidth(panel.getByText(new RegExp(DE_CUSTOMERS.detail.tables.vin)), width);
      await expectWithinWidth(vinValue, width);
      await expectWithinWidth(panel.getByText('W-12345AB'), width);

      await vinValue.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-vehicles-phone-de-${width}`, {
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
  });
});


// AUT-1766: phone and e-mail are links; editing starts only from the pencil button.
test.describe('Customer contact links (AUT-1766)', () => {
  for (const width of [375, 1280]) {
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
      if (width === 375) expect((await pencil.boundingBox())!.height).toBeGreaterThanOrEqual(44);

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
