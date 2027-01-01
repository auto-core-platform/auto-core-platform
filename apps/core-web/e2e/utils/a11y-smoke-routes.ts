import { mockErasureStatus } from './mock-erasure-status';
import { openContactMore } from './open-contact-more';
import { mockPurchaseInvoiceSummary } from './purchase-invoice-summary-mock';
import { expect, type Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { mockCursorList } from './cursor-list-mock';
import { DE_SETTINGS } from '../helpers/de-settings';
import { A11Y_SMOKE_IDS, A11Y_SMOKE_PATHS_BY_NAME } from './a11y-smoke-route-paths';
import inventoryDe from '../../../../locales/de/inventory.json' with { type: 'json' };
import workshopDe from '../../../../locales/de/workshop.json' with { type: 'json' };
import vehicleStockDe from '../../../../locales/de/vehicleStock.json' with { type: 'json' };
import financeDe from '../../../../locales/de/finance.json' with { type: 'json' };
import hrDe from '../../../../locales/de/hr.json' with { type: 'json' };
import salesDe from '../../../../locales/de/sales.json' with { type: 'json' };
import {
  createMockBay,
  createMockBrand,
  createMockCustomerDetailResponse,
  createMockEmployee,
  createMockFinanceSettings,
  createMockInventoryCount,
  createMockInventoryCountLine,
  createMockInventoryItem,
  createMockAccountingProfile,
  createMockLaborCategory,
  createMockLegalEntity,
  createMockLaborOperation,
  createMockListResponse,
  createMockPurchaseBill,
  createMockPurchaseOrder,
  createMockRevenueGroup,
  createMockSalesOrder,
  createMockStorageLocation,
  createMockVendor,
  createMockWorkshopOrder,
} from './mock-factories';
import { REVENUE_STATEMENT } from './revenue-mock';
import { OLD_PAYER_ROW } from './old-payer-rows';
import { mockVehicleOrders } from './vehicle-order-mocks';
import { createMockSupplierReturn } from './supplier-return-mocks';
import { GROSS_PROFIT_REPORT } from './gross-profit-mock';
import { mockSetupStatus } from './tenant-setup-mock';
import { COLLECTIVE_INVOICE_OVERVIEW, COLLECTIVE_INVOICE_PREVIEW, COLLECTIVE_INVOICE_SITES } from './collective-invoice-mock';

/**
 * AUT-482: the routes the shared a11y smoke spec scans. Each entry mocks the API calls its page
 * needs, so the scan runs on rendered content and not on an error state.
 */
export interface A11ySmokeRoute {
  name: string;
  path: string;
  /** Also checked at 200% zoom (the three key pages). */
  keyPage?: boolean;
  /** Registers the API mocks before navigation. */
  mock: (page: Page) => Promise<void>;
  /** Runs after the page loads, before `ready` (opens the dialog under test). */
  open?: (page: Page) => Promise<void>;
  /** Waits until the page, or the dialog it opens, has rendered. */
  ready: (page: Page) => Promise<void>;
}

async function mockApi(page: Page, path: string | RegExp, body: unknown, status = 200) {
  const matcher = typeof path === 'string' ? AutoCorePage.apiRouteMatcher(path) : path;
  await page.route(matcher, async (route) => {
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

/** Layout shell calls these on most pages; mock them so smoke tests stay offline. */
async function mockShellApis(page: Page) {
  await mockApi(page, '/api/me/sites', []);
}

/**
 * The page has rendered once its title (`h1`) is visible; pass the title to pin it. The match is
 * not exact because a detail title can carry a status badge (`SO-2026-0901Draft`).
 */
function titleReady(title?: string) {
  return async (page: Page) => {
    await expect(page.getByRole('heading', { level: 1, ...(title ? { name: title } : {}) })).toBeVisible();
  };
}

const SALES_ORDER_ID = A11Y_SMOKE_IDS.salesOrder;
const CUSTOMER_ID = A11Y_SMOKE_IDS.customer;
const WORKSHOP_ORDER_ID = A11Y_SMOKE_IDS.workshopOrder;
const PURCHASE_ORDER_ID = A11Y_SMOKE_IDS.purchaseOrder;
const VENDOR_ID = A11Y_SMOKE_IDS.vendor;

const boardMechanic = createMockEmployee({
  id: 'emp-mech-001',
  name: 'Alex Novak',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 1,
});

const boardBay = createMockBay({
  id: 'bay-001',
  name: 'Bay 01',
  isActive: true,
  sortOrder: 1,
});

const boardOrders = [
  {
    id: 'ws-board-001',
    orderNumber: 'WO-2026-0001',
    status: 'INTAKE',
    customer: { id: 'cust-1', type: 'PRIVATE', firstName: 'John', lastName: 'Doe', companyName: null },
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-2020-OCT' },
    mechanicId: boardMechanic.id,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'READY',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'ws-board-002',
    orderNumber: 'WO-2026-0002',
    status: 'SCHEDULED',
    customer: { id: 'cust-2', type: 'PRIVATE', firstName: 'Maria', lastName: 'Müller', companyName: null },
    vehicle: { id: 'veh-2', make: 'VW', model: 'Golf', year: 2022, plate: 'VW-2022-GLF' },
    mechanicId: null,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

async function mockTyrePrepare(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-prepare-list-enabled', 'true'));
  await mockShellApis(page);
  await mockApi(page, '/api/tyre-sets/prepare', {
    targetDate: '2026-12-07',
    leadWorkingDays: 1,
    state: 'OK',
    items: [
      {
        workshopOrderId: 'ws-a11y-1',
        orderNumber: 'WA-1',
        scheduledStartAt: '2026-12-07T08:00:00.000Z',
        bayName: 'Bay 1',
        plate: 'W-123',
        customerName: 'Muster GmbH',
        tyreSetId: 'set-a11y-1',
        setLabel: 'Winter',
        setNumber: 'TS-000001',
        sizes: ['205/55 R16'],
        season: 'WINTER',
        locationCode: 'R1',
        binLabel: 'F1',
        worstStatus: 'URGENT',
        dotWarning: false,
        setSource: 'ORDER_LINK',
        prepared: false,
        preparedAt: null,
      },
    ],
  });
}

const TEST_DRIVE_PROTOCOL = {
  id: 'test-drive-a11y-1',
  vehicleId: 'vehicle-a11y-1',
  startsAt: '2026-03-02T09:00:00.000Z',
  endsAt: '2026-03-02T09:30:00.000Z',
  plate: 'W-PROBE1',
  mileageOut: 42000,
  knownDamages: null,
  driverName: 'Max Muster',
  driverCompanyName: null,
  driverAddress: 'Gasse 1, 1010 Wien',
  driverPhone: null,
  licenceChecked: true,
  licenceCheckedName: 'Anna Huber',
  make: 'VW',
  model: 'Golf',
  vin: 'VIN1',
  operator: { name: 'Demo GmbH', addressStreet: null, addressZip: null, addressCity: null, phone: null, email: null },
};

export const A11Y_SMOKE_ROUTES: A11ySmokeRoute[] = [
  {
    name: 'warranty claim list',
    path: A11Y_SMOKE_PATHS_BY_NAME['warranty claim list'],
    mock: async (page) => {
      await mockApi(page, /\/api\/workshop\/warranty-claims\?/, {
        data: [
          {
            id: 'claim-a11y-1',
            workshopOrderId: WORKSHOP_ORDER_ID,
            orderNumber: 'WO-2026-0901',
            siteId: 'site-a11y-1',
            siteName: 'Wien',
            isActiveSite: true,
            vehicleName: 'VW Golf',
            vehiclePlate: 'W-123AB',
            type: 'GARANTIE',
            status: 'DRAFT',
            claimedAmountNet: '360.00',
            submitByDate: '2020-01-01',
            followUpDate: null,
            createdAt: '2020-01-01T08:00:00.000Z',
          },
        ],
        meta: { total: 1, page: 1, pageSize: 50 },
      });
    },
    ready: titleReady('Garantieanträge'),
  },
  {
    name: 'sales order detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['sales order detail'],
    keyPage: true,
    mock: async (page) => {
      await mockApi(page, `/api/sales-orders/${SALES_ORDER_ID}`, {
        ...createMockSalesOrder({ id: SALES_ORDER_ID, order_number: 'SO-2026-0901' }),
        items: [],
        notes: null,
      });
      // AUT-3376: the detail page offers the vehicles of the order's customer (the factory default).
      await mockApi(page, '/api/customers/cust-123', createMockCustomerDetailResponse({ id: 'cust-123' }));
    },
    ready: titleReady('SO-2026-0901'),
  },
  {
    name: 'customer detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['customer detail'],
    keyPage: true,
    mock: async (page) => {
      await mockApi(
        page,
        `/api/customers/${CUSTOMER_ID}`,
        createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }),
      );
      await mockApi(page, `/api/customers/${CUSTOMER_ID}/communication-preferences`, {
        customer_id: CUSTOMER_ID,
        controller_legal_entity_id: 'ctrl-1',
        controller_legal_entity_name: 'Demo Workshop GmbH',
        revision: 0,
        processing_status: 'ACTIVE',
        preferences: [],
      });
      await mockApi(page, `/api/customers/${CUSTOMER_ID}/privacy-declarations`, { controllers: [] });
      await mockErasureStatus(page, CUSTOMER_ID);
      await mockApi(page, `/api/customers/${CUSTOMER_ID}/communication-history`, {
        data: [],
        meta: { total: 0, page: 1, pageSize: 25, pageCount: 1 },
      });
      await mockApi(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
    },
    ready: async (page) => {
      await titleReady('Jane Smith')(page);
      await openContactMore(page);
      // The tyre-set summary reads the lazy `inventory` namespace and shows raw keys until it loads.
      await expect(page.getByRole('button', { name: inventoryDe.tyreStorage.summary.addSet })).toBeVisible();
    },
  },
  {
    name: 'workshop pick tote slip',
    path: A11Y_SMOKE_PATHS_BY_NAME['workshop pick tote slip'],
    mock: async (page) => {
      await mockApi(
        page,
        `/api/workshop/orders/${WORKSHOP_ORDER_ID}`,
        createMockWorkshopOrder({ id: WORKSHOP_ORDER_ID, order_number: 'WO-2026-0901' }),
      );
      // Without labels in the URL the slip reads mechanic and box from the staged boxes (AUT-4092).
      await mockApi(page, '/api/workshop/pick-staged', { data: [] });
    },
    ready: titleReady('Behälterzettel'),
  },
  {
    name: 'workshop order detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['workshop order detail'],
    keyPage: true,
    mock: async (page) => {
      await mockApi(
        page,
        `/api/workshop/orders/${WORKSHOP_ORDER_ID}`,
        createMockWorkshopOrder({ id: WORKSHOP_ORDER_ID, order_number: 'WO-2026-0901' }),
      );
      // The estimate load fails on purpose, so its unavailable alert is part of the page.
      await mockApi(
        page,
        `/api/workshop/orders/${WORKSHOP_ORDER_ID}/estimates`,
        { message: 'Estimate unavailable' },
        500,
      );
    },
    ready: titleReady('WO-2026-0901'),
  },
  {
    name: 'purchase order detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['purchase order detail'],
    mock: async (page) => {
      const vendor = createMockVendor({ id: VENDOR_ID, name: 'Bosch Automotive' });
      await mockApi(
        page,
        `/api/purchase-orders/${PURCHASE_ORDER_ID}`,
        createMockPurchaseOrder({
          id: PURCHASE_ORDER_ID,
          order_number: 'PO-2026-0901',
          status: 'DRAFT',
          vendor_id: VENDOR_ID,
          vendor,
          items: [],
        }),
      );
      await mockApi(page, `/api/purchase-orders/${PURCHASE_ORDER_ID}/receipts`, []);
      await mockApi(page, '/api/vendors', createMockListResponse([vendor]));
      await mockApi(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
      await mockApi(page, '/api/inventory', createMockListResponse([createMockInventoryItem()]));
    },
    ready: titleReady('PO-2026-0901'),
  },
  {
    name: 'workshop board',
    path: A11Y_SMOKE_PATHS_BY_NAME['workshop board'],
    mock: async (page) => {
      await mockApi(page, '/api/workshop/resources', {
        mechanics: [boardMechanic],
        bays: [boardBay],
      });
      await mockApi(page, '/api/workshop/board/active', { data: boardOrders });
    },
    ready: async (page) => {
      await expect(page.getByTestId('board-column-unassigned')).toBeVisible();
    },
  },
  {
    name: 'settings: overview',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: overview'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/tenant-setup/status', mockSetupStatus(['company', 'site', 'team']));
    },
    ready: titleReady(DE_SETTINGS.page.title),
  },
  {
    name: 'settings: finance',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: finance'],
    mock: async (page) => {
      await mockApi(page, '/api/finance/settings', createMockFinanceSettings());
      await mockApi(page, '/api/finance/revenue-groups', [
        createMockRevenueGroup({ name: 'Parts Revenue' }),
      ]);
    },
    ready: titleReady(DE_SETTINGS.tabs.finance),
  },
  {
    name: 'settings: brands',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: brands'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/settings', createMockFinanceSettings());
      await mockApi(page, '/api/finance/revenue-groups', []);
      await mockApi(page, '/api/brands', createMockListResponse([createMockBrand({ name: 'Stellantis' })]));
    },
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.tabs.brands })).toBeVisible({
        timeout: 15_000,
      });
    },
  },
  {
    name: 'settings: legal entity accounting',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: legal entity accounting'],
    mock: async (page) => {
      await mockShellApis(page);
      const entity = createMockLegalEntity({ id: 'le-a11y-1', name: 'Autohaus Beispiel GmbH' });
      await mockApi(page, '/api/legal-entities', [entity]);
      await mockApi(
        page,
        `/api/legal-entities/${entity.id}/accounting-profile`,
        createMockAccountingProfile({ legal_entity_id: entity.id }),
      );
    },
    ready: async (page) => {
      await expect(page.getByRole('link', { name: DE_SETTINGS.legalEntities.detail.accounting.open })).toBeVisible({
        timeout: 15_000,
      });
    },
  },
  {
    name: 'settings: storage locations',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: storage locations'],
    mock: async (page) => {
      await mockApi(page, '/api/finance/settings', createMockFinanceSettings());
      await mockApi(page, '/api/inventory/locations/tree', [createMockStorageLocation({ name: 'Aisle F' })]);
    },
    ready: titleReady(DE_SETTINGS.tabs.locations),
  },
  {
    name: 'settings: labor',
    path: A11Y_SMOKE_PATHS_BY_NAME['settings: labor'],
    mock: async (page) => {
      await mockApi(page, '/api/finance/settings', createMockFinanceSettings());
      await mockApi(
        page,
        '/api/labor/categories',
        createMockListResponse([createMockLaborCategory({ name: 'Diagnostic Labor' })]),
      );
      await mockApi(
        page,
        '/api/labor/operations',
        createMockListResponse([createMockLaborOperation({ description: 'Engine Diagnostics' })]),
      );
    },
    ready: titleReady(DE_SETTINGS.tabs.labor),
  },
  {
    name: 'customers list with add customer dialog open',
    path: A11Y_SMOKE_PATHS_BY_NAME['customers list with add customer dialog open'],
    mock: async (page) => {
      await mockApi(page, '/api/customers', createMockListResponse([]));
    },
    open: async (page) => {
      const { DE_CUSTOMERS } = await import('../helpers/de-customers');
      await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).createButton.click();
    },
    ready: async (page) => {
      const { DE_CUSTOMERS } = await import('../helpers/de-customers');
      await expect(page.getByRole('dialog', { name: DE_CUSTOMERS.dialog.addTitle })).toBeVisible();
    },
  },
  {
    name: 'sales orders list',
    path: A11Y_SMOKE_PATHS_BY_NAME['sales orders list'],
    mock: async (page) => {
      await mockApi(page, '/api/sales-orders', createMockListResponse([]));
    },
    ready: titleReady(),
  },
  {
    name: 'collective invoice',
    path: A11Y_SMOKE_PATHS_BY_NAME['collective invoice'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/sales/collective-invoices/preview', COLLECTIVE_INVOICE_PREVIEW);
    },
    ready: async (page) => {
      await titleReady(salesDe.invoices.collective.title)(page);
      await expect(page.getByText('LS-2026-000001')).toBeVisible();
    },
  },
  {
    name: 'collective invoices of a month',
    path: A11Y_SMOKE_PATHS_BY_NAME['collective invoices of a month'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/me/sites', COLLECTIVE_INVOICE_SITES);
      await mockApi(page, '/api/sales/collective-invoices/overview', COLLECTIVE_INVOICE_OVERVIEW);
    },
    ready: async (page) => {
      await titleReady(salesDe.invoices.collective.overview.title)(page);
      await expect(page.getByRole('link', { name: 'Muster GmbH' })).toBeVisible();
    },
  },
  {
    name: 'purchase orders list',
    path: A11Y_SMOKE_PATHS_BY_NAME['purchase orders list'],
    mock: async (page) => {
      await mockApi(page, '/api/purchase-orders', createMockListResponse([]));
    },
    ready: titleReady(),
  },
  {
    name: 'goods without order',
    path: A11Y_SMOKE_PATHS_BY_NAME['goods without order'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/vendors', createMockListResponse([createMockVendor({ id: VENDOR_ID })]));
      await mockApi(page, '/api/inventory/locations', []);
    },
    ready: titleReady(),
  },
  {
    name: 'receive delivery',
    path: A11Y_SMOKE_PATHS_BY_NAME['receive delivery'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/purchase-deliveries/vendors', [{ id: VENDOR_ID, name: 'Nordstern', openOrders: 2 }]);
      await mockApi(page, '/api/inventory/locations', []);
    },
    ready: titleReady(),
  },
  {
    name: 'parts shortage queue',
    path: A11Y_SMOKE_PATHS_BY_NAME['parts shortage queue'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/parts-requisitions/shortages', { data: [], meta: { total: 0, page: 1, pageSize: 1, pageCount: 1 } });
      await mockApi(page, '/api/vendors', createMockListResponse([]));
    },
    ready: titleReady(),
  },
  {
    name: 'inventory list',
    path: A11Y_SMOKE_PATHS_BY_NAME['inventory list'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/inventory', createMockListResponse([createMockInventoryItem()]));
      await mockApi(page, '/api/brands', createMockListResponse([]));
      await mockApi(page, '/api/inventory/locations', []);
    },
    ready: async (page) => {
      await expect(
        page.getByRole('heading', { level: 1, name: inventoryDe.partsList.title }),
      ).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    name: 'inventory value',
    path: A11Y_SMOKE_PATHS_BY_NAME['inventory value'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/inventory-value', {
        date: '2026-12-05',
        today: '2026-12-05',
        legalEntityId: 'le-a11y-1',
        siteId: null,
        legalEntities: [{ id: 'le-a11y-1', name: 'Muster GmbH' }],
        sites: [],
        rows: [{ itemId: 'item-a11y-1', sku: 'A11Y-1', name: 'Ölfilter', unit: 'pcs', quantity: '2', averageUnitCost: '4.5000', value: '9.00', stockQuantity: '2' }],
        totalValue: '9.00',
        unvaluedCount: 0,
        lateCountDifferences: null,
        totalValueWithLate: '9.00',
      });
    },
    ready: async (page) => {
      await titleReady(inventoryDe.value.title)(page);
      await expect(page.getByText('A11Y-1')).toBeVisible();
    },
  },
  {
    name: 'vehicle stock list',
    path: A11Y_SMOKE_PATHS_BY_NAME['vehicle stock list'],
    mock: async (page) => {
      await mockApi(page, '/api/vehicle-stock', createMockListResponse([]));
    },
    ready: titleReady(),
  },
  {
    name: 'vehicle arrival check',
    path: A11Y_SMOKE_PATHS_BY_NAME['vehicle arrival check'],
    mock: async (page) => {
      await mockApi(page, '/api/vehicle-arrival-checks/candidates', []);
    },
    ready: titleReady(),
  },
  {
    name: 'transport damages',
    path: A11Y_SMOKE_PATHS_BY_NAME['transport damages'],
    mock: async (page) => {
      await mockApi(page, '/api/vehicle-arrival-checks/claims', { data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 0 } });
    },
    ready: titleReady(),
  },
  {
    name: 'supplier returns list',
    path: A11Y_SMOKE_PATHS_BY_NAME['supplier returns list'],
    mock: async (page) => {
      await mockApi(page, '/api/supplier-returns', { data: [createMockSupplierReturn()], meta: { page: 1, hasMore: false } });
    },
    ready: titleReady(financeDe.supplierReturns.list.title),
  },
  {
    name: 'supplier return detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['supplier return detail'],
    mock: async (page) => {
      await mockApi(page, '/api/supplier-returns/return-a11y-1', createMockSupplierReturn({ id: 'return-a11y-1' }));
    },
    ready: titleReady('RS-2026-0001'),
  },
  {
    name: 'vehicle order list',
    path: A11Y_SMOKE_PATHS_BY_NAME['vehicle order list'],
    mock: mockVehicleOrders,
    ready: titleReady(),
  },
  {
    name: 'vehicle order new',
    path: A11Y_SMOKE_PATHS_BY_NAME['vehicle order new'],
    mock: mockVehicleOrders,
    ready: titleReady(),
  },
  {
    name: 'vehicle order detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['vehicle order detail'],
    mock: mockVehicleOrders,
    ready: titleReady('VO-2026-0001'),
  },
  {
    name: 'vendors list',
    path: A11Y_SMOKE_PATHS_BY_NAME['vendors list'],
    mock: async (page) => {
      await mockApi(page, '/api/vendors', createMockListResponse([]));
    },
    ready: titleReady(),
  },
  {
    name: 'inventory counts list',
    path: A11Y_SMOKE_PATHS_BY_NAME['inventory counts list'],
    mock: async (page) => {
      const rows = [createMockInventoryCount({ id: A11Y_SMOKE_IDS.inventoryCount, status: 'COUNTING', lineCount: 3, countedLineCount: 1 })];
      await mockCursorList(page, { path: '/api/inventory-counts', rows });
    },
    ready: titleReady(inventoryDe.inventoryCounts.list.title),
  },
  {
    name: 'inventory count detail',
    path: A11Y_SMOKE_PATHS_BY_NAME['inventory count detail'],
    mock: async (page) => {
      await mockApi(
        page,
        `/api/inventory-counts/${A11Y_SMOKE_IDS.inventoryCount}`,
        createMockInventoryCount({
          id: A11Y_SMOKE_IDS.inventoryCount,
          status: 'COUNTING',
          lineCount: 1,
          lines: [createMockInventoryCountLine()],
        }),
      );
    },
    ready: titleReady('IV-2026-0001'),
  },
  {
    name: 'open campaigns list',
    path: A11Y_SMOKE_PATHS_BY_NAME['open campaigns list'],
    mock: async (page) => {
      await mockApi(page, '/api/vehicle-notices/open/makes', { data: [] });
      await mockApi(page, '/api/vehicle-notices/open', { data: [], total: 0, page: 1, limit: 25 });
    },
    ready: titleReady(),
  },
  {
    name: 'old payers list',
    path: A11Y_SMOKE_PATHS_BY_NAME['old payers list'],
    mock: (page) => mockApi(page, '/api/vehicle-old-payers', { data: [OLD_PAYER_ROW], total: 1, page: 1, limit: 25 }),
    ready: titleReady('Alte Zahler'),
  },
  {
    name: 'bank reconciliation',
    path: A11Y_SMOKE_PATHS_BY_NAME['bank reconciliation'],
    mock: async (page) => {
      await page.addInitScript(() => {
        window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true');
      });
      await mockShellApis(page);
      await mockApi(page, '/api/bank-reconciliation/transactions', {
        data: [
          {
            id: 'tx-a11y-1',
            legal_entity_id: 'le-a11y-1',
            import_id: 'imp-a11y-1',
            receiving_iban: 'AT611904300234573201',
            booking_date: '2026-11-10',
            value_date: '2026-11-10',
            amount: '1250.50',
            currency: 'EUR',
            is_credit: true,
            non_eur: false,
            remitter_name: 'Max Mustermann',
            remitter_iban_last4: '4321',
            reference_text: 'Rechnung RE-2026-0901',
            bank_ref: 'REF-A11Y-1',
            status: 'UNMATCHED',
            version: 1,
            createdAt: '2026-11-10T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null, hasNextPage: false },
      });
      await mockApi(page, '/api/bank-reconciliation/transactions/tx-a11y-1/suggestions', {
        data: [
          {
            invoiceId: 'inv-a11y-1',
            invoiceNumber: 'RE-2026-0901',
            outstandingAmount: '1250.50',
            suggestedAmount: '1250.50',
            remainingInvoiceAmount: '0.00',
            unallocatedTransferAmount: '0.00',
            score: 100,
            reasons: [
              { code: 'AMOUNT_EXACT', value: '1250.50' },
              { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-2026-0901' },
            ],
          },
        ],
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.bankReconciliation.title)(page);
      await expect(page.getByText('RE-2026-0901').first()).toBeVisible();
    },
  },
  {
    name: 'booking requests',
    path: A11Y_SMOKE_PATHS_BY_NAME['booking requests'],
    mock: async (page) => {
      await page.addInitScript(() => {
        window.localStorage.setItem('e2e-online-booking-enabled', 'true');
      });
      await mockShellApis(page);
      await mockApi(page, '/api/online-booking/requests/summary', { count: 1, nextExpiresAt: '2026-12-09T09:00:00.000Z' });
      await mockApi(page, '/api/online-booking/requests', {
        items: [
          {
            id: 'req-a11y-1',
            customerName: 'Erika Muster',
            email: 'erika@example.com',
            plate: 'W 123 AB',
            phone: null,
            vehicleLabel: 'VW Golf',
            message: null,
            appointmentTypeName: 'Service',
            bayName: 'Bay 1',
            slotStartAt: '2026-12-10T09:00:00.000Z',
            slotEndAt: '2026-12-10T10:00:00.000Z',
            holdExpiresAt: '2026-12-09T09:00:00.000Z',
          },
        ],
      });
    },
    ready: async (page) => {
      await titleReady(workshopDe.bookingRequests.title)(page);
      await expect(page.getByText('Erika Muster').first()).toBeVisible();
    },
  },
  {
    name: 'legacy open items',
    path: A11Y_SMOKE_PATHS_BY_NAME['legacy open items'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/legacy-open-items/closure', { legal_entities: [] });
      await mockApi(page, '/api/finance/legacy-open-items', {
        as_of: '2026-11-01',
        items: [
          {
            id: 'oi-a11y-1',
            customer_id: 'cust-a11y-1',
            customer_name: 'Muster GmbH',
            doc_type: 'INVOICE',
            doc_no: 'OLD-001',
            doc_date: '2026-09-30',
            due_date: '2026-10-14',
            currency: 'EUR',
            original_amount: '120.00',
            remaining_amount: '70.00',
            overdue: true,
            days_overdue: 18,
            next_due_date: '2026-12-15',
            instalments: [
              { due_date: '2026-10-14', remaining_amount: '40.00', overdue: true },
              { due_date: '2026-12-15', remaining_amount: '30.00', overdue: false },
            ],
            overdue_instalment_count: 1,
            overdue_amount: '40.00',
          },
        ],
        page: 1,
        page_size: 50,
        total: 1,
        totals: { remaining_amount: '70.00', overdue_amount: '40.00' },
        aging: {
          overdue_amount: '70.00',
          buckets: [
            { bucket: 'DAYS_1_30', count: 1, remaining_amount: '70.00' },
            { bucket: 'DAYS_31_60', count: 0, remaining_amount: '0.00' },
            { bucket: 'DAYS_61_90', count: 0, remaining_amount: '0.00' },
            { bucket: 'DAYS_91_PLUS', count: 0, remaining_amount: '0.00' },
          ],
        },
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.legacyOpenItems.title)(page);
      await expect(page.locator('[data-testid^="legacy-open-item-"]:visible').first()).toBeVisible();
    },
  },
  {
    name: 'receivables',
    path: A11Y_SMOKE_PATHS_BY_NAME['receivables'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/receivables/deposits', { items: [] });
      await mockApi(page, '/api/finance/receivables/summary', {
        referenceDate: '2026-12-05',
        totalOutstanding: '700.00',
        totalOverdue: '700.00',
        invoiceCount: 1,
        totalCustomerCredit: '0.00',
        creditInvoiceCount: 0,
        nonEurInvoiceCount: 0,
        buckets: [{ bucket: 'DAYS_1_30', invoiceCount: 1, outstanding: '700.00' }],
      });
      await mockApi(page, '/api/finance/receivables', {
        data: [
          {
            id: 'rec-a11y-1',
            invoiceNumber: 'RE-A11Y-1',
            status: 'ISSUED',
            invoiceDate: '2026-11-02',
            dueDate: '2026-11-20',
            customerId: 'cust-a11y-1',
            customerName: 'Muster GmbH',
            customerType: 'COMPANY',
            legalEntityId: null,
            legalEntityName: null,
            siteId: null,
            siteName: null,
            currency: 'EUR',
            gross: '1000.00',
            credited: '0.00',
            paid: '300.00',
            outstanding: '700.00',
            daysOverdue: 15,
            bucket: 'DAYS_1_30',
            lastPaymentDate: null,
            paymentUnderReview: false,
            overpayment: false,
            customerCredit: '0.00',
          },
        ],
        meta: { nextCursor: null, hasNextPage: false, limit: 50, totalCount: 1 },
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.receivables.title)(page);
      await expect(page.getByText('RE-A11Y-1').first()).toBeVisible();
    },
  },
  {
    name: 'revenue',
    path: A11Y_SMOKE_PATHS_BY_NAME['revenue'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/revenue-report', REVENUE_STATEMENT);
    },
    ready: async (page) => {
      await titleReady(financeDe.revenue.title)(page);
      await expect(page.getByRole('link', { name: 'RE-2026-0002' })).toBeVisible();
    },
  },
  {
    name: 'recapitulative statement',
    path: A11Y_SMOKE_PATHS_BY_NAME['recapitulative statement'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/recapitulative-statement', {
        rows: [
          {
            sellerVatId: 'ATU12345678',
            customerVatId: 'DE123456789',
            customerName: 'Muster GmbH',
            kind: 'SUPPLY',
            netAmount: '1000.00',
          },
        ],
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.recapitulativeStatement.title)(page);
      await expect(page.getByText('DE123456789')).toBeVisible();
    },
  },
  {
    name: 'gross profit',
    path: A11Y_SMOKE_PATHS_BY_NAME['gross profit'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/gross-profit', GROSS_PROFIT_REPORT);
    },
    ready: async (page) => {
      await titleReady(financeDe.grossProfit.title)(page);
      await expect(page.getByRole('list', { name: financeDe.grossProfit.title })).toBeVisible();
    },
  },
  {
    name: 'dunning',
    path: A11Y_SMOKE_PATHS_BY_NAME['dunning'],
    mock: async (page) => {
      await page.addInitScript(() => {
        window.localStorage.setItem('e2e-dunning-enabled', 'true');
      });
      await mockShellApis(page);
      await mockApi(page, '/api/finance/settings', createMockFinanceSettings({ legal_entity_id: 'le-a11y-1' }));
    },
    ready: titleReady(financeDe.dunning.title),
  },
  {
    name: 'payment journal',
    path: A11Y_SMOKE_PATHS_BY_NAME['payment journal'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/finance/payment-journal/summary', {
        from: '2026-12-05',
        to: '2026-12-05',
        entryCount: 1,
        totals: [{ currency: 'EUR', cash: '0.00', card: '50.00', bankTransfer: '0.00', payout: '0.00', total: '50.00', offset: '0.00' }],
        sites: [],
      });
      await mockApi(page, '/api/finance/payment-journal', {
        data: [
          {
            id: 'pj-a11y-1',
            kind: 'PAYMENT',
            date: '2026-12-05',
            recordedAt: '2026-12-05T09:00:00.000Z',
            valueDate: '2026-12-05',
            invoiceId: 'inv-a11y-1',
            invoiceNumber: 'RE-A11Y-1',
            customerName: 'Muster GmbH',
            siteName: null,
            method: 'CARD',
            amount: '50.00',
            currency: 'EUR',
            countsAsMoney: true,
            reversed: false,
            reference: null,
            receiptNumber: null,
            userName: null,
          },
        ],
        meta: { nextCursor: null, hasNextPage: false, limit: 50 },
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.paymentJournal.title)(page);
      await expect(page.getByText('RE-A11Y-1').first()).toBeVisible();
    },
  },
  {
    name: 'cash book',
    path: A11Y_SMOKE_PATHS_BY_NAME['cash book'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/sites/e2e-site-id/cash-book', {
        usesRegister: true,
        country: 'DE',
        privateAllowed: true,
        smallExpenseLimit: 100,
        registers: [{ id: 'reg-a11y', name: 'Theke', testEnvironment: false, expectedCash: '100.00' }],
        registerId: 'reg-a11y',
        safeBalance: '0.00',
        entries: [],
        safeEntries: [],
      });
      await mockApi(page, '/api/sites/e2e-site-id/cash-registers/reg-a11y/approvals', { data: [], nextCursor: null });
      const register = '/api/sites/e2e-site-id/cash-book/registers/reg-a11y';
      await mockApi(page, `${register}/report`, { openDayBefore: null });
      await mockApi(page, `${register}/closings`, { data: [] });
    },
    ready: async (page) => {
      await titleReady(financeDe.cashBook.title)(page);
      await expect(page.getByText(financeDe.cashBook.empty)).toBeVisible();
    },
  },
  {
    name: 'payables',
    path: A11Y_SMOKE_PATHS_BY_NAME['payables'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockPurchaseInvoiceSummary(page);
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [
          createMockPurchaseBill({
            id: 'pay-a11y-1',
            vendor_invoice_number: 'PAY-A11Y-1',
            vendor: createMockVendor({ id: 'v-a11y-1', name: 'Teile GmbH' }),
            status: 'POSTED',
            due_date: '2026-12-31',
            open_amount: '100.00',
          }),
        ],
      });
    },
    ready: async (page) => {
      await titleReady(financeDe.payables.title)(page);
      await expect(page.getByText('PAY-A11Y-1').first()).toBeVisible();
    },
  },
  {
    name: 'tyre prepare list',
    path: A11Y_SMOKE_PATHS_BY_NAME['tyre prepare list'],
    mock: mockTyrePrepare,
    ready: async (page) => {
      await expect(page.getByTestId('prepare-row-ws-a11y-1:set-a11y-1')).toBeVisible();
    },
  },
  {
    name: 'mechanic leave',
    path: A11Y_SMOKE_PATHS_BY_NAME['mechanic leave'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/mechanic/queue', { data: [] });
      await mockApi(page, '/api/hr/me/clock', { state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] });
      await mockApi(page, '/api/hr/me/leave', {
        year: 2026,
        allowanceMinutes: 12000,
        carryoverMinutes: 0,
        remainingMinutes: 12000,
        bookings: [],
      });
      await mockApi(page, '/api/hr/me', {
        employee: { id: 'emp-a11y-1', name: 'Lukas Hofer', role: 'MECHANIC', annualLeaveMinutes: 12000 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12000,
        timezone: 'Europe/Vienna',
      });
    },
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: hrDe.leave.mechanic.title })).toBeVisible();
      await expect(page.getByText(hrDe.leave.mechanic.empty)).toBeVisible();
    },
  },
  {
    name: 'mechanic times',
    path: A11Y_SMOKE_PATHS_BY_NAME['mechanic times'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/mechanic/queue', { data: [] });
      await mockApi(page, '/api/hr/me/attendance/events', []);
      await mockApi(page, '/api/hr/me/attendance/day-totals', []);
      await mockApi(page, '/api/hr/me', {
        employee: { id: 'emp-a11y-1', name: 'Lukas Hofer', role: 'MECHANIC', annualLeaveMinutes: 12000 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12000,
        timezone: 'Europe/Vienna',
      });
    },
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: hrDe.clock.myTimes.title })).toBeVisible();
      await expect(page.getByText(hrDe.clock.myTimes.empty)).toBeVisible();
    },
  },
  {
    name: 'tyre prepare print',
    path: A11Y_SMOKE_PATHS_BY_NAME['tyre prepare print'],
    mock: mockTyrePrepare,
    ready: async (page) => {
      await expect(page.getByTestId('prepare-print-box').first()).toBeVisible();
    },
  },
  {
    name: 'planner day list',
    path: A11Y_SMOKE_PATHS_BY_NAME['planner day list'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/workshop/settings', { timezone: 'Europe/Vienna', slotMinutes: 30, openingHours: [] });
      await mockApi(page, '/api/workshop/planner', {
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        bays: [],
        openings: [],
        holidays: [],
        employeesAway: [],
        bookings: [],
        onlineRequests: [],
        unassignedOrders: [
          { orderId: 'ws-a11y-1', orderNumber: 'WA-1', status: 'SCHEDULED', scheduledStartAt: '2026-08-21T06:00:00.000Z' },
        ],
        unassignedTotal: 1,
      });
    },
    ready: async (page) => {
      await expect(page.getByRole('cell', { name: '08:00–08:00' })).toBeVisible();
    },
  },
  {
    name: 'test drive protocol',
    path: A11Y_SMOKE_PATHS_BY_NAME['test drive protocol'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/vehicle-stock/test-drives/test-drive-a11y-1', TEST_DRIVE_PROTOCOL);
    },
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: vehicleStockDe.testDrive.print.title })).toBeVisible();
    },
  },
  {
    name: 'loaner who had',
    path: A11Y_SMOKE_PATHS_BY_NAME['loaner who had'],
    mock: async (page) => {
      await mockShellApis(page);
      await mockApi(page, '/api/workshop/loaner-vehicles', { data: [] });
    },
    ready: titleReady(workshopDe.loaner.whoHad.title),
  },
];
