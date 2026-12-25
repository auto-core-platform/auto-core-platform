import { expect, test, type Page } from '../fixtures/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { DE_SHELL } from '../helpers/de-shell';
import { expectVisualMatch, prepareVisualPage } from '../helpers/visual';
import { expectVisualDashboardReady, mockVisualDashboard } from '../helpers/visual-dashboard';
import { A11Y_SMOKE_IDS } from '../utils/a11y-smoke-route-paths';
import { A11Y_SMOKE_ROUTES, type A11ySmokeRoute } from '../utils/a11y-smoke-routes';
import { mockCursorList } from '../utils/cursor-list-mock';
import {
  createMockCustomer,
  createMockFinanceSettings,
  createMockInventoryItem,
  createMockVehicle,
  createMockVehicleListItem,
  createMockWorkshopOrder,
} from '../utils/mock-factories';
import { mockJson, mockVehicleDetailRoutes } from '../utils/start-service-mocks';

/**
 * AUT-657: one screenshot per core page (the login page is in its own describe because it needs the dev server).
 * Pages that the a11y smoke suite already mocks reuse those mocks, so both suites see the same data.
 */

type VisualPage = Pick<A11ySmokeRoute, 'path' | 'mock' | 'ready'> & {
  name: string;
};

/** The a11y route, with `extraMocks` for what a screenshot needs beyond a scan. They are registered last, so they win. */
function a11yRoute(name: string, extraMocks?: (page: Page) => Promise<void>): VisualPage {
  const route = A11Y_SMOKE_ROUTES.find((candidate) => candidate.name === name);
  if (!route) throw new Error(`No a11y smoke route named "${name}"`);
  return {
    ...route,
    name: name.replace(/\W+/g, '-'),
    mock: async (page) => {
      await route.mock(page);
      await extraMocks?.(page);
    },
  };
}

const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-visual-1', year: 2020, make: 'Skoda', model: 'Octavia', plate: 'W-4711X' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith', email: 'jane.smith@example.com' }),
};

const NO_RECEIVABLES = {
  referenceDate: '2026-06-15',
  totalOutstanding: '0.00',
  totalOverdue: '0.00',
  invoiceCount: 0,
  nonEurInvoiceCount: 0,
  totalCustomerCredit: '0.00',
  creditInvoiceCount: 0,
  buckets: [],
};

const PAGES: VisualPage[] = [
  {
    name: 'dashboard',
    path: '/dashboard',
    mock: mockVisualDashboard,
    ready: expectVisualDashboardReady,
  },
  {
    name: 'customers',
    path: '/customers',
    mock: async (page) => {
      await mockCursorList(page, {
        path: '/api/customers',
        rows: [
          createMockCustomer({ id: 'c-1', first_name: 'Jane', last_name: 'Smith', email: 'jane.smith@example.com' }),
          createMockCustomer({ id: 'c-2', first_name: 'Max', last_name: 'Mustermann', email: 'max@example.com' }),
          createMockCustomer({
            id: 'c-3',
            type: 'COMPANY',
            company_name: 'Acme Motors GmbH',
            first_name: null,
            last_name: null,
            email: 'office@acme.example',
          }),
        ],
        // The count of the hidden legacy customers comes from the same endpoint: there are none.
        filterRows: (rows, params) => (params.get('restricted') === 'true' ? [] : rows),
      });
    },
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Acme Motors GmbH')).toBeVisible();
    },
  },
  a11yRoute('customer detail', (page) => mockJson(page, '/api/finance/receivables/summary', NO_RECEIVABLES)),
  a11yRoute('workshop order detail', async (page) => {
    // The factory dates the order today, but the page is rendered at the fixed time.
    await mockJson(
      page,
      `/api/workshop/orders/${A11Y_SMOKE_IDS.workshopOrder}`,
      createMockWorkshopOrder({
        id: A11Y_SMOKE_IDS.workshopOrder,
        order_number: 'WO-2026-0901',
        createdAt: '2026-06-15T06:30:00.000Z',
        updatedAt: '2026-06-15T06:30:00.000Z',
      }),
    );
    // The a11y scan wants the error alert of a failed load, the screenshot does not.
    await mockJson(page, `/api/workshop/orders/${A11Y_SMOKE_IDS.workshopOrder}/estimates`, { data: [] });
    await mockJson(page, `/api/workshop/orders/${A11Y_SMOKE_IDS.workshopOrder}/check-in`, null);
    await mockJson(page, '/api/vehicles/veh-123', createMockVehicleListItem({ ...createMockVehicle(), vin: null }));
  }),
  {
    name: 'vehicle-detail',
    path: `/vehicles/${vehicle.id}`,
    mock: (page) => mockVehicleDetailRoutes(page, vehicle),
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
  },
  a11yRoute('inventory list', async (page) => {
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [
        createMockInventoryItem({
          id: 'inv-1',
          sku: 'BRK-001',
          name: 'Bremsbeläge',
          warehouse_location: 'Regal A-01',
          warehouse_location_quantity: 10,
          default_location: 'Regal A-01',
        }),
        createMockInventoryItem({ id: 'inv-2', sku: 'OIL-005', name: 'Motoröl 5W-30', brand: 'Castrol', status: 'OUT_OF_STOCK', stock_quantity: 0, quantity_available: 0 }),
      ],
    });
    await mockJson(page, '/api/inventory/price-operations', { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } });
  }),
  a11yRoute('settings: finance', (page) =>
    // The factory has no value for these selects, they would stay blank.
    mockJson(page, '/api/finance/settings', {
      ...createMockFinanceSettings(),
      estimate_overrun_threshold_pct: '15',
      write_off_small_amount_limit: '5',
      write_off_skonto_percent_limit: '3',
    }),
  ),
];

test.describe('core pages', () => {
  for (const visualPage of PAGES) {
    test(visualPage.name, async ({ page }) => {
      await prepareVisualPage(page);
      await visualPage.mock(page);
      await new AutoCorePage(page, visualPage.name).navigate(visualPage.path);
      await visualPage.ready(page);
      await expectVisualMatch(page, visualPage.name);
    });
  }
});

/** AUT-659: the same pages in the dark theme (system default, so the emulated colour scheme switches it). */
const DARK_PAGE_NAMES = ['dashboard', 'customer-detail', 'workshop-order-detail', 'inventory-list'];

test.describe('core pages (dark)', () => {
  test.use({ colorScheme: 'dark' });

  for (const visualPage of PAGES.filter((candidate) => DARK_PAGE_NAMES.includes(candidate.name))) {
    test(`${visualPage.name}-dark`, async ({ page }) => {
      await prepareVisualPage(page);
      await visualPage.mock(page);
      await new AutoCorePage(page, visualPage.name).navigate(visualPage.path);
      await visualPage.ready(page);
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await expectVisualMatch(page, `${visualPage.name}-dark`);
    });
  }
});

test.describe('login page', () => {
  // The e2e bundle skips auth at build time; only the dev server (port 5175) can show the form.
  test.use({ baseURL: 'http://localhost:5175' });

  test('login', async ({ page }) => {
    await prepareVisualPage(page);
    // Same trick as login.spec.ts: patch the two flags that make the app skip the sign-in form.
    await page.route(/\/src\/lib\/(firebase|runtime-flags)\.ts/, async (route) => {
      const response = await route.fetch();
      const source = (await response.text())
        .replace('export const firebaseConfigMissing = !hasFirebaseConfig', 'export const firebaseConfigMissing = false')
        .replace(/import\.meta\.env\.VITE_E2E_SKIP_AUTH === ["']true["']/, 'false');
      await route.fulfill({ response, body: source });
    });
    await page.route('**/identitytoolkit.googleapis.com/**', (route) => route.abort());

    await page.goto('/login');
    await expect(page.getByLabel(DE_SHELL.login.email)).toBeVisible();
    await expectVisualMatch(page, 'login');
  });
});

