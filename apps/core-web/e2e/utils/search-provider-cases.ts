import type { Locator, Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { inventoryHistoryPage } from '../helpers/inventory-history-page';
import {
  createMockCreditNote,
  createMockCustomerDetailResponse,
  createMockEmployee,
  createMockLaborOperation,
  createMockLegalEntity,
  createMockInventoryCount,
  createMockInventoryItem,
  createMockPurchaseBill,
  createMockPurchaseOrder,
  createMockSalesOrder,
  createMockStockTransfer,
  createMockVehicleListItem,
  createMockVendor,
} from './mock-factories';

/** Cases of global-search-providers.spec.ts (AUT-2451): the hit of every provider and the mocked page it opens. */
export type Mock = [path: string | RegExp, body: unknown];
export type Case = {
  type: string;
  title: string;
  id: string;
  href: string;
  path: string;
  query?: string;
  /** localStorage flags of the e2e harness the page needs. */
  storage?: Record<string, string>;
  /** API payloads of the opened page. */
  mocks: Mock[];
  /** What the opened page shows for this entity. */
  shows: (page: Page) => Locator;
};

export const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const list = <T,>(data: T[]) => ({ data, meta: { nextCursor: null, hasNextPage: false, limit: 25 }, total: data.length });
const heading = (name: string) => (page: Page) => page.getByRole('heading', { name }).first();
const text = (value: string) => (page: Page) => page.getByText(value).first();


export const SITE = 'a0000000-0000-4000-8000-000000000009';
export const uid = (n: number) => `c${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;
export const ORDER = uid(5);
const stockVehicle = (id: string) => ({
  id, year: 2020, make: 'Volkswagen', model: 'Golf', vin: null, plate: 'STK-2026-0001', color: null, stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: null,
  cost_basis: 10000, first_registration_date: '2020-01-02', reserved_for_customer_id: null, location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
});

export const PROVIDER_CASES: Case[] = [
  {
    type: 'customer', title: 'Erika Musterfrau', id: uid(1), href: `/customers/${uid(1)}`, path: `/customers/${uid(1)}`,
    mocks: [
      [/\/api\/tyre-sets\/by-customer\/.*/, []],
      [new RegExp(`/api/customers/${uid(1)}/activity`), list([])],
      [`/api/customers/${uid(1)}`, createMockCustomerDetailResponse({ id: uid(1), first_name: 'Erika', last_name: 'Musterfrau' })],
    ],
    shows: heading('Erika Musterfrau'),
  },
  {
    type: 'vehicle', title: 'W-MUS1', id: uid(2), href: `/vehicles/${uid(2)}`, path: `/vehicles/${uid(2)}`,
    mocks: [
      [`/api/vehicles/${uid(2)}/inspection-records`, []],
      [`/api/vehicles/${uid(2)}/notices`, { data: [] }],
      [`/api/vehicles/${uid(2)}/pickerl-open-order`, null],
      ['/api/inspection-source-connections', { data: [] }],
      [/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, []],
      [`/api/vehicles/${uid(2)}/parties`, { data: [], suggested_bill_to: null }],
      [
        `/api/vehicles/${uid(2)}`,
        {
          ...createMockVehicleListItem({ id: uid(2), make: 'VW', model: 'Golf', plate: 'W-MUS1', vin: null }),
          first_registration_date: null, sales_orders: [], workshop_orders: [], invoices: [],
          pickerl_due: { due_month: null, status: 'UNKNOWN', rule_id: 'm1-legacy-pre-2027', warnings: [], last_inspected_on: null },
        },
      ],
    ],
    shows: text('W-MUS1'),
  },
  {
    type: 'stock_vehicle', title: 'STK-2026-0001', id: uid(3), href: `/vehicle-stock/${uid(3)}`, path: `/vehicle-stock/${uid(3)}`,
    mocks: [
      [`/api/vehicle-stock/${uid(3)}/listing`, {}],
      [`/api/vehicles/${uid(3)}/notices`, { data: [], open_count: 0 }],
      [`/api/vehicle-stock/${uid(3)}`, stockVehicle(uid(3))],
    ],
    shows: text('STK-2026-0001'),
  },
  {
    type: 'tyre_set', title: 'Winterräder T-1130QA', id: uid(4), href: `/workshop/tyre-storage/${uid(4)}`, path: `/workshop/tyre-storage/${uid(4)}`,
    mocks: [
      [
        `/api/tyre-sets/${uid(4)}`,
        {
          id: uid(4), number: 'TS-000042', tyreCount: 4, rimType: 'ALLOY', dotCodes: [], customerId: uid(1), vehicleId: uid(2), siteId: SITE, locationId: 'loc-1', locationCode: 'R1', label: 'Winterräder T-1130QA', status: 'IN_STORAGE',
          customerName: 'Erika Musterfrau', vehiclePlate: 'W-1130QA', vehicleLabel: 'VW Golf', size: '205/55 R16', season: 'WINTER', notes: null,
          createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z', history: [],
        },
      ],
    ],
    shows: heading('Winterräder T-1130QA'),
  },
  {
    type: 'workshop_order', title: 'WO-2026-0042', id: ORDER, href: `/workshop/orders/${ORDER}`, path: `/workshop/orders/${ORDER}`,
    mocks: [], shows: heading('WO-2026-0042'),
  },
  {
    type: 'appointment', title: 'WO-2026-0043', id: uid(7), href: `/workshop/orders/${uid(7)}`, path: `/workshop/orders/${uid(7)}`,
    mocks: [], shows: heading('WO-2026-0043'),
  },
  {
    type: 'booking_request', title: 'IL-4WD1', id: uid(8), href: '/workshop/booking-requests?q=IL-4WD1', path: '/workshop/booking-requests', query: 'q=IL-4WD1',
    storage: { 'e2e-online-booking-enabled': 'true' },
    mocks: [
      ['/api/online-booking/requests/summary', { count: 1, nextExpiresAt: '2099-12-09T09:00:00.000Z' }],
      [
        '/api/online-booking/requests',
        { items: [{ id: uid(8), customerName: 'Anna Alpin', email: 'anna@example.com', plate: 'IL-4WD1', phone: null, vehicleLabel: 'VW Golf', message: null, appointmentTypeName: 'Service', bayName: 'Bay 1', slotStartAt: '2099-12-10T09:00:00.000Z', slotEndAt: '2099-12-10T10:00:00.000Z', holdExpiresAt: '2099-12-09T09:00:00.000Z', customerStatus: 'NEW', vehicleStatus: 'NEW', openOrder: null }] },
      ],
    ],
    shows: text('Anna Alpin'),
  },
  {
    type: 'estimate', title: 'KV-2026-0018', id: uid(9), href: `/workshop/orders/${ORDER}#estimate-version-2`, path: `/workshop/orders/${ORDER}`,
    mocks: [],
    shows: text('KV-2026-0018'),
  },
  {
    type: 'sales_order', title: 'SO-2026-0001', id: uid(10), href: `/sales-orders/${uid(10)}`, path: `/sales-orders/${uid(10)}`,
    mocks: [
      [`/api/sales-orders/${uid(10)}`, { ...createMockSalesOrder({ id: uid(10), order_number: 'SO-2026-0001' }), notes: null }],
      // AUT-3376: the order page loads its customer's vehicles.
      ['/api/customers/cust-123', createMockCustomerDetailResponse({ id: 'cust-123' })],
    ],
    shows: heading('SO-2026-0001'),
  },
  {
    type: 'vehicle_sale', title: 'VS-2026-0001', id: uid(11), href: `/vehicle-stock/sales/${uid(11)}`, path: `/vehicle-stock/sales/${uid(11)}`,
    mocks: [
      ['/api/employees', []],
      [`/api/vehicle-stock/${uid(3)}`, stockVehicle(uid(3))],
      [`/api/vehicle-stock/${uid(3)}/listing`, {}],
      [`/api/vehicles/${uid(3)}/notices`, { data: [], open_count: 0 }],
      [
        `/api/vehicle-sales/${uid(11)}`,
        {
          id: uid(11), sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: uid(3), customer_id: uid(1), sale_price: 12000, contract_concluded_at: '2026-10-01T00:00:00.000Z',
          handed_over_at: '2026-10-08T00:00:00.000Z', buyer_is_consumer: true, gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null, garantie_months: null,
          garantie_terms: null, trade_in_purchase: null, customer: { id: uid(1), type: 'PRIVATE', first_name: 'Berta', last_name: 'Käufer', email: null },
        },
      ],
    ],
    // The sale page names the vehicle and the buyer, not the sale number.
    shows: (page) => page.getByRole('combobox', { name: /Käufer Berta Käufer/ }),
  },
  {
    type: 'invoice', title: 'RE-2026-0012', id: uid(12), href: `/sales/invoices/${uid(12)}`, path: `/sales/invoices/${uid(12)}`,
    mocks: [
      [`/api/invoices/${uid(12)}/settlement`, []],
      [
        `/api/sales/invoices/${uid(12)}`,
        {
          id: uid(12), status: 'FINALIZED', invoice_number: 'RE-2026-0012', date: '2026-09-21T00:00:00.000Z', due_date: '2026-10-05T00:00:00.000Z', total_net: '100.00',
          total_tax: '20.00', total_gross: '120.00', tax_mode: 'STANDARD', workshop_order_id: null,
          customer: { id: uid(1), type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: 'jane@example.com', phone: null },
          items: [],
        },
      ],
    ], shows: heading('RE-2026-0012'),
  },
  {
    type: 'credit_note', title: 'GS-2026-0001', id: uid(13), href: `/finance/credit-notes/${uid(13)}`, path: `/finance/credit-notes/${uid(13)}`,
    mocks: [[`/api/credit-notes/${uid(13)}`, createMockCreditNote({ id: uid(13), status: 'ISSUED', creditNumber: 'GS-2026-0001' })]],
    shows: text('GS-2026-0001'),
  },
  {
    type: 'legacy_open_item', title: 'RE-A-1001', id: uid(14), href: '/finance/legacy-open-items?search=RE-A-1001', path: '/finance/legacy-open-items', query: 'search=RE-A-1001',
    mocks: [
      ['/api/finance/legacy-open-items/closure', { legal_entities: [] }],
      [
        '/api/finance/legacy-open-items',
        {
          as_of: '2026-12-01', page: 1, page_size: 50, total: 1, totals: { remaining_amount: '120.00', overdue_amount: '120.00' },
          aging: { buckets: [] },
          items: [{ id: uid(14), customer_id: null, customer_name: 'Erika Musterfrau', doc_type: 'RE', doc_no: 'RE-A-1001', doc_date: '2025-01-10', due_date: '2025-02-10', currency: 'EUR', original_amount: '120.00', remaining_amount: '120.00', overdue: true, days_overdue: 300, next_due_date: null, instalments: [], overdue_instalment_count: 0, overdue_amount: '120.00' }],
        },
      ],
    ], shows: text('RE-A-1001'),
  },
  {
    type: 'part', title: 'Bremsbelag BP 1', id: uid(15), href: `/inventory/${uid(15)}/ledger?sku=BP%201`, path: `/inventory/${uid(15)}/ledger`, query: 'sku=BP+1',
    mocks: [
      [`/api/inventory/${uid(15)}/history`, inventoryHistoryPage([])],
      [`/api/inventory/${uid(15)}`, createMockInventoryItem({ id: uid(15), sku: 'BP 1', name: 'Bremsbelag BP 1' })],
    ],
    shows: text('Bremsbelag BP 1'),
  },
  {
    type: 'labor_operation', title: 'Ölwechsel AW-100', id: uid(16), href: '/settings/labor', path: '/settings/labor',
    mocks: [
      ['/api/labor/categories', []],
      ['/api/labor/price-groups', []],
      ['/api/parts-price-groups', []],
      ['/api/labor/packages', { data: [] }],
      ['/api/labor/operations', { data: [createMockLaborOperation({ id: uid(16), code: 'AW-100', description: 'Ölwechsel AW-100' })], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }],
    ], shows: text('Ölwechsel AW-100'),
  },
  {
    type: 'vendor', title: 'Teile Huber GmbH', id: uid(17), href: `/vendors/${uid(17)}`, path: `/vendors/${uid(17)}`,
    mocks: [[`/api/vendors/${uid(17)}`, createMockVendor({ id: uid(17), name: 'Teile Huber GmbH' })]],
    shows: heading('Teile Huber GmbH'),
  },
  {
    type: 'purchase_order', title: 'PO-2026-0001', id: uid(18), href: `/purchase-orders/${uid(18)}`, path: `/purchase-orders/${uid(18)}`,
    mocks: [[`/api/purchase-orders/${uid(18)}`, createMockPurchaseOrder({ id: uid(18), order_number: 'PO-2026-0001' })]],
    shows: heading('PO-2026-0001'),
  },
  {
    type: 'purchase_invoice', title: 'ER-2026-0001', id: uid(19), href: `/purchase-bills/${uid(19)}`, path: `/purchase-bills/${uid(19)}`,
    mocks: [[`/api/purchase-invoices/${uid(19)}`, createMockPurchaseBill({ id: uid(19), vendor_invoice_number: 'ER-2026-0001' })]],
    shows: text('ER-2026-0001'),
  },
  {
    type: 'stock_transfer', title: 'ST-2026-0001', id: uid(20), href: `/stock-transfers/${uid(20)}`, path: `/stock-transfers/${uid(20)}`,
    mocks: [[`/api/stock-transfers/${uid(20)}`, createMockStockTransfer({ id: uid(20), transferNumber: 'ST-2026-0001', fromSiteName: 'Wien', toSiteName: 'Graz' })]],
    shows: text('ST-2026-0001'),
  },
  {
    type: 'inventory_count', title: 'IC-2026-0001', id: uid(21), href: `/inventory-counts/${uid(21)}`, path: `/inventory-counts/${uid(21)}`,
    mocks: [[`/api/inventory-counts/${uid(21)}`, createMockInventoryCount({ id: uid(21), countNumber: 'IC-2026-0001', status: 'OPEN', lines: [], lineCount: 0 })]],
    shows: text('IC-2026-0001'),
  },
  {
    type: 'vehicle_notice', title: 'UIA-RC-77', id: 'UIA-RC-77', href: '/vehicles/open-campaigns?code=UIA-RC-77', path: '/vehicles/open-campaigns', query: 'code=UIA-RC-77',
    mocks: [
      ['/api/vehicle-notices/open/makes', { data: [] }],
      [
        '/api/vehicle-notices/open',
        {
          data: [{ id: 'notice-1', vehicle_id: uid(2), type: 'CAMPAIGN', title: 'Rückruf UIA-RC-77', body: null, status: 'OPEN', due_date: null, due_mileage: null, external_ref: 'UIA-RC-77', source: 'LEGACY_IMPORT', resolved_at: null, workshop_order_id: null, workshop_order_number: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', vehicle: { id: uid(2), make: 'VW', model: 'Golf', plate: 'W-MUS1', vin: null } }],
          total: 1, page: 1, limit: 25,
        },
      ],
    ], shows: text('UIA-RC-77'),
  },
  {
    type: 'employee', title: 'Hans Mechaniker', id: uid(24), href: '/hr/employees', path: '/hr/employees',
    mocks: [
      ['/api/tenant-members', { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }],
      ['/api/employees', { data: [createMockEmployee({ id: uid(24), name: 'Hans Mechaniker' })], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }],
    ], shows: text('Hans Mechaniker'),
  },
  {
    type: 'user', title: 'Anna Advisor', id: uid(25), href: '/settings/team', path: '/settings/team',
    mocks: [['/api/tenant-members', { data: [{ id: uid(25), tenantId: 't1', userId: 'u1', email: 'anna.advisor@example.test', firstName: 'Anna', lastName: 'Advisor', role: 'SALES', isActive: true, invitationStatus: 'ACCEPTED', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }]],
    shows: text('Anna Advisor'),
  },
  {
    type: 'legal_entity', title: 'Demo Workshop GmbH', id: uid(26), href: '/settings/legal-entities', path: '/settings/legal-entities',
    mocks: [['/api/legal-entities', [createMockLegalEntity({ id: uid(26), name: 'Demo Workshop GmbH' })]]], shows: text('Demo Workshop GmbH'),
  },
  {
    type: 'site', title: 'Standort Wien', id: uid(27), href: '/settings/sites', path: '/settings/sites',
    mocks: [['/api/sites', [{ id: uid(27), code: 'WIE', name: 'Standort Wien', legalEntityId: uid(26), legalEntityName: 'Demo Workshop GmbH', isActive: true }]], ['/api/legal-entities', []], ['/api/tenant-members', { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }]],
    shows: text('Standort Wien'),
  },
];
export async function mockEstimates(page: Page) {
  const version = (id: string, n: number) => ({
    id, version: n, status: 'SENT', sent_at: '2026-12-01T08:00:00.000Z', sent_channel: 'EMAIL', valid_from: null, valid_until: '2026-12-30T08:00:00.000Z',
    total_net: '180.00', total_tax: '36.00', total_gross: '216.00', snapshot_sha256: null, legal_text_version: null, retain_until: null, legal_hold: false,
    pdf_generated_at: '2026-12-01T08:00:00.000Z', pdf_generation_error: null, approval: null,
  });
  const estimate = {
    id: uid(9), workshop_order_id: ORDER, estimate_number: 'KV-2026-0018', year: 2026, created_at: '2026-12-01T07:00:00.000Z', versions: [version('v1', 1), version('v2', 2)],
    overrun_warning: null, send_enabled: false, overrun_threshold_pct: '15.00', current_total_gross: null, deviation_pct: null, deviates: false, customer_send_blockers: [],
  };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER}/estimates`), (route) => route.fulfill(json({ data: [estimate] })));
}

