/**
 * Mock data factories for Auto Core Platform E2E tests.
 *
 * Each factory accepts a strongly-typed `overrides` object so TypeScript can
 * validate that callers only provide fields that exist on the returned shape
 * (aligned with `src/api/generated/openapi.ts` and the Prisma schema).
 *
 * Schema-First Rule: When the Prisma schema or OpenAPI contract changes, update
 * the relevant factory here so that mock data never drifts from the real API shape.
 */

import type { components } from '../../src/api/generated/openapi';
import type { InventoryCount, InventoryCountLine } from '../../src/api/inventory-counts';
import type { StockTransfer } from '../../src/api/stock-transfers';

// ---------------------------------------------------------------------------
// Shared sub-entities
// ---------------------------------------------------------------------------

type MockVehicle = {
  id: string;
  make: string;
  model: string;
  year: number;
  plate: string;
};

type MockCustomer = {
  id: string;
  type: 'PRIVATE' | 'COMPANY';
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  /** AUT-2624: the email address is confirmed for order communication. */
  contact_email_ok?: boolean;
};

/** Minimal brand shape used inside vendor/test payloads. */
type MockBrand = {
  id: number;
  name: string;
  isVehicleMake: boolean;
  isPartManufacturer: boolean;
};

export const createMockBrand = (
  overrides: Partial<MockBrand> = {}
): MockBrand => ({
  id: 1,
  name: 'Bosch',
  isVehicleMake: false,
  isPartManufacturer: true,
  ...overrides,
});

/**
 * Aligns with the frontend `Vendor` interface from `src/api/types.ts`.
 * Includes `account_number` and `supportedBrands` so vendor-related mocks
 * remain type-safe without needing `as any` or manual spreads.
 */
type MockVendorShape = {
  id: string;
  name: string;
  status: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  account_number: string;
  supportedBrands: MockBrand[];
  payment_term_days?: number | null;
  skonto_days?: number | null;
  skonto_percent?: string | null;
};

export const createMockVehicle = (overrides: Partial<MockVehicle> = {}): MockVehicle => ({
  id: 'veh-123',
  make: 'Skoda',
  model: 'Octavia',
  year: 2020,
  plate: 'SK-2020-OCT',
  ...overrides,
});

export const createMockVehicleListItem = (
  overrides: Partial<Omit<MockVehicle, 'plate'> & { plate: string | null; vin: string | null; customer: Partial<MockCustomer> | null }> = {},
) => ({
  id: 'veh-list-123',
  make: 'Toyota',
  model: 'Corolla',
  year: 2021,
  engine_code: '2ZR-FAE',
  vin: 'JTD1234567890VIN',
  plate: 'TY-2021-COR',
  createdAt: '2026-03-01T10:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  customer: createMockCustomer(),
  ...overrides,
});

type MockVehicleStockRow = {
  id: string;
  make: string;
  model: string;
  year: number;
  vin: string | null;
  plate: string | null;
  color: string | null;
  stock_status: string | null;
  inventory_role: string;
  mileage: number | null;
  draft_purchase_id?: string | null;
  purchase_number?: string | null;
  created_at?: string | null;
};

export const createMockVehicleStockRow = (
  overrides: Partial<MockVehicleStockRow> = {},
): MockVehicleStockRow => ({
  id: 'stock-veh-123',
  make: 'Volkswagen',
  model: 'Golf',
  year: 2018,
  vin: 'WVWZZZ1JZXW000001',
  plate: 'W-GO-2018',
  color: 'Black',
  stock_status: 'IN_STOCK',
  inventory_role: 'USED',
  mileage: 98000,
  draft_purchase_id: null,
  ...overrides,
});

export const createMockCustomer = (overrides: Partial<MockCustomer> = {}): MockCustomer => ({
  id: 'cust-123',
  type: 'PRIVATE',
  first_name: 'John',
  last_name: 'Doe',
  company_name: null,
  email: 'john.doe@example.com',
  phone: null,
  // AUT-2479: a mock customer has the full identity an order needs.
  address_street: 'Hauptstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
  ...overrides,
});

// ---------------------------------------------------------------------------
// Customer Detail Response (GET /api/customers/:id)
// ---------------------------------------------------------------------------

type MockSalesOrderSummary = {
  id: string;
  order_number: string;
  status: string;
  total_amount: string | number;
  createdAt: string;
};

type MockWorkshopLineItemSummary = {
  quantity: number;
  unitPrice: number;
};

type MockWorkshopTaskSummary = {
  lineItems?: MockWorkshopLineItemSummary[];
};

type MockWorkshopOrderSummary = {
  id: string;
  order_number?: string;
  status: string;
  createdAt: string;
  scheduled_start_at?: string | null;
  vehicle_id?: string;
  tasks?: MockWorkshopTaskSummary[];
};

type MockInvoiceSummary = {
  id: string;
  invoice_number: string | null;
  status: string;
  date: string;
  total_gross: string | number;
};

type MockVehicleDetail = MockVehicle & {
  vin?: string | null;
};

/**
 * Customer detail response shape used by the current CustomerDetail.tsx view.
 * This mock matches the local frontend shape consumed in E2E tests and does
 * not claim to include every field from the full GET /api/customers/:id API contract.
 */
type MockCustomerHistoryMeta = {
  page: number;
  pageSize: number;
  totalCount: number;
  pageCount: number;
  hasMore: boolean;
};

export type MockCustomerVehicleParty = {
  id: string;
  vehicle_id: string;
  role: string;
  valid_from: string | null;
  valid_to: string | null;
  source: string;
  is_active: boolean;
  vehicle: { id: string; make: string; model: string; plate: string | null; vin?: string | null };
};

type MockCustomerDetailResponse = MockCustomer & {
  vat_id?: string | null;
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  address_country?: string | null;
  sales_orders?: MockSalesOrderSummary[];
  workshop_orders?: MockWorkshopOrderSummary[];
  invoices?: MockInvoiceSummary[];
  vehicles?: MockVehicleDetail[];
  vehicle_parties?: MockCustomerVehicleParty[];
  workshop_orders_meta?: MockCustomerHistoryMeta;
  invoices_meta?: MockCustomerHistoryMeta;
};

export const createMockCustomerDetailResponse = (
  overrides: Partial<MockCustomerDetailResponse> = {},
): MockCustomerDetailResponse => ({
  id: 'cust-123',
  type: 'PRIVATE',
  first_name: 'John',
  last_name: 'Doe',
  company_name: null,
  email: 'john.doe@example.com',
  phone: '+43 1 234 5678',
  vat_id: null,
  address_street: null,
  address_zip: null,
  address_city: null,
  address_country: null,
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  vehicles: [],
  vehicle_parties: [],
  workshop_orders_meta: {
    page: 1,
    pageSize: 10,
    totalCount: 0,
    pageCount: 1,
    hasMore: false,
  },
  invoices_meta: {
    page: 1,
    pageSize: 10,
    totalCount: 0,
    pageCount: 1,
    hasMore: false,
  },
  ...overrides,
});

export const createMockVendor = (overrides: Partial<MockVendorShape> = {}): MockVendorShape => ({
  id: 'vendor-123',
  name: 'Bosch Automotive',
  status: 'ACTIVE',
  email: 'vendor@bosch.com',
  phone: null,
  address: null,
  account_number: 'ACC-001',
  supportedBrands: [],
  ...overrides,
});

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

type MockInventoryItem = {
  id: string;
  sku: string;
  name: string;
  brand: string;
  status: string;
  price: number;
  stock_quantity: number;
  quantity_available: number;
  unit?: string;
  warehouse_location?: string | null;
  warehouse_location_quantity?: number | null;
  warehouse_location_more?: number;
  default_location?: string | null;
  cost_price?: number | null;
};

export const createMockInventoryItem = (
  overrides: Partial<MockInventoryItem> = {},
): MockInventoryItem => ({
  id: '00000000-0000-4000-8000-000000000001',
  sku: 'TEST-SKU-1',
  name: 'Test Item Name',
  brand: 'Bosch',
  status: 'IN_STOCK',
  price: 100,
  // The real API always sends the key to who may see prices; without it the app looks the price up (AUT-3137).
  cost_price: null,
  stock_quantity: 10,
  quantity_available: 10,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Purchase Orders
// ---------------------------------------------------------------------------

type MockPurchaseOrder = {
  id: string;
  order_number: string;
  status: string;
  vendor_id: string;
  vendor: MockVendorShape;
  items: unknown[];
  expected_delivery_date: string | null;
  sent_at: string | null;
  createdAt: string;
  updatedAt: string;
};

export const createMockPurchaseOrder = (
  overrides: Partial<MockPurchaseOrder> = {},
): MockPurchaseOrder => ({
  id: 'po-123',
  order_number: 'PO-2026-0001',
  status: 'DRAFT',
  vendor_id: 'vendor-123',
  vendor: createMockVendor(),
  items: [],
  expected_delivery_date: null,
  sent_at: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

// ---------------------------------------------------------------------------
// Purchase Bills (Purchase Invoices)  — backend endpoint: /api/purchase-invoices
// ---------------------------------------------------------------------------

type MockPurchaseBill = {
  id: string;
  invoice_number?: string | null;
  vendor_invoice_number: string;
  status: string;
  invoice_date: string;
  due_date: string;
  skonto_deadline?: string | null;
  skonto_percent?: string | null;
  total_amount: string;
  lines: unknown[];
  vendor_id: string;
  vendor: MockVendorShape;
  createdAt: string;
  updatedAt: string;
};

export const createMockPurchaseBill = (
  overrides: Partial<MockPurchaseBill> = {},
): MockPurchaseBill => {
  const vendor = overrides.vendor ?? createMockVendor();
  const now = new Date().toISOString();
  // Like the server (AUT-2571): the stored total is the sum of the stored line totals unless a spec sets it.
  const lineSum = (overrides.lines ?? []).reduce<number>(
    (sum, line) => sum + Math.round(Number((line as { line_total?: string }).line_total ?? 0) * 100),
    0,
  );
  return {
    id: 'bill-123',
    vendor_invoice_number: 'B-2026-001',
    status: 'DRAFT',
    invoice_date: now.slice(0, 10),
    due_date: now.slice(0, 10),
    total_amount: (lineSum / 100).toFixed(2),
    lines: [],
    vendor_id: vendor.id,
    vendor,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
};

// ---------------------------------------------------------------------------
// Sales Orders
// ---------------------------------------------------------------------------

type MockSalesOrder = {
  id: string;
  order_number: string;
  status: string;
  customer: MockCustomer;
  vehicle: MockVehicle | null;
  invoice: null;
  items: unknown[];
  total_amount: string;
  createdAt: string;
  updatedAt: string;
};

export const createMockSalesOrder = (
  overrides: Partial<MockSalesOrder> = {},
): MockSalesOrder => ({
  id: 'so-123',
  order_number: 'SO-2026-0001',
  status: 'DRAFT',
  customer: createMockCustomer(),
  vehicle: createMockVehicle(),
  invoice: null,
  items: [],
  total_amount: '0.00',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

// ---------------------------------------------------------------------------
// Workshop Orders
// ---------------------------------------------------------------------------

type MockWorkshopTask = {
  id: string;
  title: string;
  done: boolean;
  status: string;
  lineItems: MockWorkshopTaskLineItem[];
  mechanicNotes: string;
};

type MockWorkshopTaskLineItem = {
  id: string;
  type: 'PART' | 'LABOR';
  catalogItemId?: string | null;
  itemNo: string;
  description: string;
  qty: number;
  unitPrice: number;
};

type MockWorkshopOrder = {
  id: string;
  order_number: string;
  status: string;
  reported_issue: string;
  staging_location_id?: string | null;
  stagingLocationId?: string | null;
  scheduled_start_at?: string | null;
  mechanic_id?: string | null;
  mechanic_name?: string | null;
  /** AUT-4906: who looks after the customer. */
  service_advisor_id?: string | null;
  service_advisor_name?: string | null;
  service_advisor_active?: boolean | null;
  customer: MockCustomer;
  vehicle: MockVehicle;
  tasks: MockWorkshopTask[];
  createdAt: string;
  updatedAt: string;
};

export const createMockWorkshopOrder = (
  overrides: Partial<MockWorkshopOrder> = {},
): MockWorkshopOrder => ({
  id: 'ws-123',
  order_number: 'WO-2026-0001',
  status: 'INTAKE',
  reported_issue: 'Vehicle maintenance',
  staging_location_id: null,
  stagingLocationId: null,
  customer: createMockCustomer(),
  vehicle: createMockVehicle(),
  tasks: [
    {
      id: 'TASK-1',
      title: 'General Inspection',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [
        {
          id: 'line-1',
          type: 'PART',
          catalogItemId: 'catalog-oil-filter',
          itemNo: '06J-115-403-Q',
          description: 'Oil Filter',
          qty: 2,
          unitPrice: 19.9,
        },
      ],
      mechanicNotes: '',
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

// ---------------------------------------------------------------------------
// Storage Locations
// ---------------------------------------------------------------------------

type MockStorageLocation = {
  id: string;
  name: string;
  code: string;
  type: 'warehouse' | 'aisle' | 'shelf' | 'bin' | 'customer_storage' | 'staging_tote';
  parent_id?: string | null;
};

export const createMockStorageLocation = (
  overrides: Partial<MockStorageLocation> = {},
): MockStorageLocation => ({
  id: 'loc-tote-001',
  name: 'Staging Tote 001',
  code: 'TOTE-001',
  type: 'staging_tote',
  parent_id: null,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Labor
// ---------------------------------------------------------------------------

type MockLaborOperation = {
  id: string;
  code: string;
  description: string;
  standardAw: number;
  standardHours: number;
  hourlyRate: number;
};

export const createMockLaborOperation = (
  overrides: Partial<MockLaborOperation> = {},
): MockLaborOperation => ({
  id: 'labor-1',
  code: 'L001',
  description: 'Standard Service',
  standardAw: 1.0,
  standardHours: 1.0,
  hourlyRate: 100,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Shared list response wrapper
// ---------------------------------------------------------------------------

type MockFinanceSettings = {
  id: number;
  fiscal_year_start_month: number;
  legal_entity_id: string | null;
  lock_date: string | null;
  invoice_prefix: string;
  next_invoice_number: number;
  credit_note_prefix?: string;
  next_credit_note_number?: number;
  next_credit_note_number_without_year?: number;
};

export const createMockFinanceSettings = (
  overrides: Partial<MockFinanceSettings> = {}
): MockFinanceSettings => ({
  id: 1,
  fiscal_year_start_month: 1,
  legal_entity_id: null,
  lock_date: null,
  invoice_prefix: 'INV-',
  next_invoice_number: 1000,
  ...overrides,
});

type MockRevenueGroup = {
  id: number;
  name: string;
  description?: string | null;
  tax_rate: number;
  account_number: string;
  is_default: boolean;
  is_active: boolean;
  catalog_item_count: number;
  margin_rule_count: number;
};

export const createMockRevenueGroup = (
  overrides: Partial<MockRevenueGroup> = {}
): MockRevenueGroup => ({
  id: 1,
  name: 'Parts Sales',
  description: 'Parts revenue',
  tax_rate: 25,
  account_number: '4000',
  is_default: true,
  is_active: true,
  catalog_item_count: 0,
  margin_rule_count: 0,
  ...overrides,
});

type MockEmployee = {
  id: string;
  name: string;
  role: components['schemas']['EmployeeRole'];
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export const createMockEmployee = (
  overrides: Partial<MockEmployee> = {}
): MockEmployee => ({
  id: 'employee-1',
  name: 'Alex Novak',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 10,
  createdAt: '2026-04-21T09:00:00.000Z',
  updatedAt: '2026-04-21T09:00:00.000Z',
  ...overrides,
});

type MockBay = {
  id: string;
  name: string;
  kind: 'LIFT' | 'ALIGNMENT' | 'WASH' | 'OTHER';
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export const createMockBay = (
  overrides: Partial<MockBay> = {}
): MockBay => ({
  id: 'bay-1',
  name: 'Bay 01',
  kind: 'OTHER',
  isActive: true,
  sortOrder: 1,
  createdAt: '2026-04-21T09:15:00.000Z',
  updatedAt: '2026-04-21T09:15:00.000Z',
  ...overrides,
});

export const createMockPlannerBooking = (overrides: Record<string, unknown> & { id: string }) => {
  const { id, ...rest } = overrides
  return {
    orderId: `order-${id}`,
    orderNumber: `WO-2026-${id}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: 'bay-1',
    mechanicId: null,
    mechanicName: null,
    scheduledStartAt: '2026-12-07T08:00:00.000Z',
    scheduledEndAt: '2026-12-07T09:00:00.000Z',
    vehicle: { id: `veh-${id}`, make: 'VW', model: 'Golf', year: 2020, plate: `W-${id}A` },
    ...rest,
  }
}

type MockLaborCategoryChild = {
  id: string;
  name: string;
  description: string | null;
  sort_order: number | null;
  parent_id: string | null;
  default_hourly_rate: number | null;
  is_active: boolean;
  createdAt: string;
  updatedAt: string;
};

type MockLaborCategory = {
  id: string;
  name: string;
  description: string | null;
  sort_order: number | null;
  parent_id: string | null;
  default_hourly_rate: number | null;
  is_active: boolean;
  createdAt: string;
  updatedAt: string;
  children: MockLaborCategoryChild[];
};

export const createMockLaborCategory = (
  overrides: Partial<MockLaborCategory> = {}
): MockLaborCategory => ({
  id: 'cat-1',
  name: 'Engine Repair',
  description: null,
  sort_order: 10,
  parent_id: null,
  default_hourly_rate: 150.00,
  is_active: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  children: [],
  ...overrides,
});

/**
 * Wraps an array of items in the standard `{ data, meta }` envelope that all
 * Auto Core list endpoints return.
 *
 * Some endpoints expose pagination as `pageCount` while others use
 * `totalPages`, so mocks include both keys.
 */
// Reuse the hosted contract (src/api/stock-transfers) so the mock can never
// drift from the real response shape; only line overrides stay partial.
type MockStockTransfer = Omit<StockTransfer, 'lines'> & {
  lines: Array<Partial<StockTransfer['lines'][number]>>;
};

export const createMockStockTransfer = (
  overrides: Partial<MockStockTransfer> = {},
): MockStockTransfer => ({
  id: 'transfer-1',
  transferNumber: 'TR-2026-0001',
  fromSiteId: 'site-from',
  fromSiteName: 'Wien',
  toSiteId: 'site-to',
  toSiteName: 'München',
  status: 'REQUESTED',
  version: 1,
  requestedByUserId: 'user-1',
  requestedByMe: false,
  approvedByUserId: null,
  shippedByUserId: null,
  receivedByUserId: null,
  rejectReason: null,
  cancelReason: null,
  returnReason: null,
  note: null,
  neededBy: null,
  workshopOrderId: null,
  workshopOrderNumber: null,
  createdAt: '2026-09-17T10:00:00.000Z',
  updatedAt: '2026-09-17T10:00:00.000Z',
  lines: [
    {
      id: 'line-1',
      catalogItemId: 'catalog-1',
      requestedQty: '2.000',
      approvedQty: '0.000',
      shippedQty: '0.000',
      receivedQty: '0.000',
      returnedQty: '0.000',
      missingQty: '0.000',
      lostQty: '0.000',
      returningQty: '0.000',
      blockedQty: '0.000',
      wrongItemNote: null,
      sourceLocationId: null,
      destLocationId: null,
    },
  ],
  ...overrides,
});

type MockLegalEntity = {
  id: string;
  tenant_id: string;
  name: string;
  country_iso: 'AT' | 'DE';
  is_active: boolean;
  address_street: string | null;
  address_line2: string | null;
  address_zip: string | null;
  address_city: string | null;
  tax_number: string | null;
  vat_id: string | null;
  iban: string | null;
  bic: string | null;
  bank_name: string | null;
  email: string | null;
  phone: string | null;
  registration_number: string | null;
  registration_court: string | null;
  representatives: string | null;
  payment_terms_days: number | null;
  payment_terms_text: string | null;
  freight_in_inventory_cost: boolean;
  print_service_advisor: boolean;
  shop_supplies_enabled: boolean;
  shop_supplies_percent: string | null;
  shop_supplies_base: 'LABOR' | 'PARTS' | 'BOTH';
  shop_supplies_cap_net: string | null;
  shop_supplies_revenue_group: string | null;
  seller_readiness: {
    is_ready: boolean;
    missing_fields: string[];
  };
};

type MockAccountingProfile = {
  id: string;
  tenant_id: string;
  legal_entity_id: string;
  version: number;
  is_enabled: boolean;
  profile_code: string | null;
  format_version: string | null;
  chart: string | null;
  account_length: number | null;
  advisor_number: string | null;
  client_number: string | null;
  fiscal_year_start_month: number | null;
  default_debtor_account: string | null;
  serializer_params: {
    rzl?: {
      firmNumber?: string | null;
      costCenterLength?: number | null;
      steuercodes?: {
        vat20?: string | null;
        vat13?: string | null;
        vat10?: string | null;
      };
    };
  };
  serializer_released: boolean;
  export_missing_fields: string[];
  mapping_rules: Array<{
    sourceCategoryKey: string;
    sourceCategoryLabel: string;
    taxMode: 'STANDARD' | 'MARGIN_SCHEME';
    taxRate: string;
    revenueAccount: string;
    taxTreatment: 'automatic' | 'manual_bu';
    buKey?: string | null;
  }>;
  required_source_categories: Array<{
    key: string;
    label: string;
    taxMode: 'STANDARD' | 'MARGIN_SCHEME';
    taxRate: string;
    suggestedRevenueAccount: string | null;
  }>;
  optional_source_categories: MockAccountingProfile['required_source_categories'];
  mapping_readiness: {
    is_ready: boolean;
    missing_fields: string[];
    unmapped_categories: string[];
  };
  issuance_unmapped_tax_rates: string[];
};

export const createMockAccountingProfile = (
  overrides: Partial<MockAccountingProfile> = {},
): MockAccountingProfile => ({
  id: 'accounting-profile-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'legal-entity-1',
  version: 1,
  is_enabled: false,
  profile_code: null,
  format_version: null,
  chart: null,
  account_length: null,
  advisor_number: null,
  client_number: null,
  fiscal_year_start_month: null,
  default_debtor_account: null,
  serializer_params: {},
  serializer_released: false,
  export_missing_fields: [],
  mapping_rules: [],
  required_source_categories: [
    {
      key: 'labor',
      label: 'Labor / workshop services',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      suggestedRevenueAccount: null,
    },
    {
      key: 'manual_line',
      label: 'Manual invoice lines',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      suggestedRevenueAccount: null,
    },
    {
      key: 'vehicle_margin',
      label: 'Vehicle margin scheme',
      taxMode: 'MARGIN_SCHEME',
      taxRate: '0.00',
      suggestedRevenueAccount: null,
    },
  ],
  optional_source_categories: [],
  mapping_readiness: {
    is_ready: false,
    missing_fields: [
      'advisor_number',
      'client_number',
      'account_length',
      'default_debtor_account',
      'mapping_rules',
    ],
    unmapped_categories: ['labor', 'manual_line', 'vehicle_margin'],
  },
  issuance_unmapped_tax_rates: ['20.00', '13.00', '10.00', '0.00'],
  ...overrides,
});

export const createMockLegalEntity = (
  overrides: Partial<MockLegalEntity> = {},
): MockLegalEntity => ({
  id: 'legal-entity-1',
  tenant_id: 'tenant-1',
  name: 'Example GmbH',
  country_iso: 'AT',
  is_active: true,
  address_street: 'Hauptstraße 1',
  address_line2: null,
  address_zip: '1010',
  address_city: 'Wien',
  tax_number: null,
  vat_id: null,
  iban: null,
  bic: null,
  bank_name: null,
  email: null,
  phone: null,
  registration_number: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: null,
  freight_in_inventory_cost: true,
  print_service_advisor: false,
  shop_supplies_enabled: false,
  shop_supplies_percent: null,
  shop_supplies_base: 'BOTH',
  shop_supplies_cap_net: null,
  shop_supplies_revenue_group: null,
  seller_readiness: {
    is_ready: false,
    missing_fields: ['vat_id', 'payment_terms'],
  },
  ...overrides,
});

type MockReleasedDelivery = {
  id: string;
  deliveryNumber: string;
  deliveryDate: string;
  salesOrderId: string;
  orderNumber: string;
  openNet: string;
  recipient: { id: string; name: string };
  billable: boolean;
  invoice: { id: string; invoiceNumber: string } | null;
};

type MockCreditNote = {
  id: string;
  customerName?: string | null;
  originalInvoiceNumber?: string | null;
  originalInvoiceId: string;
  status: 'DRAFT' | 'FINALIZED' | 'VOID';
  creditNumber: string | null;
  date: string;
  reason: string;
  /** AUT-4541: the goods of a collective invoice stay with the customer and are billed again. */
  billingError?: boolean;
  releasedDeliveries?: MockReleasedDelivery[];
  version: number;
  totalNet: string;
  totalTax: string;
  totalGross: string;
  items: Array<{
    id: string;
    originalInvoiceItemId: string;
    quantity: string;
    snapshot: Record<string, unknown> | null;
  }>;
  remainingLines: Array<{
    originalItemId: string;
    originalQuantity?: string;
    originalNet?: string;
    originalTax?: string;
    remainingQuantity: string;
    remainingNet: string;
    remainingTax: string;
    remainingGross: string;
  }>;
};

export const createMockCreditNote = (
  overrides: Partial<MockCreditNote> = {},
): MockCreditNote => ({
  id: 'credit-note-1',
  originalInvoiceId: 'invoice-1',
  status: 'DRAFT',
  creditNumber: null,
  date: '2026-09-22',
  reason: 'Wrong quantity billed',
  version: 1,
  totalNet: '50.00',
  totalTax: '10.00',
  totalGross: '60.00',
  items: [
    {
      id: 'credit-item-1',
      originalInvoiceItemId: 'invoice-item-1',
      quantity: '1.000',
      snapshot: null,
    },
  ],
  remainingLines: [
    {
      originalItemId: 'invoice-item-1',
      remainingQuantity: '1.000',
      remainingNet: '50.00',
      remainingTax: '10.00',
      remainingGross: '60.00',
    },
  ],
  ...overrides,
});

export const createMockInvoiceCreditContext = (
  overrides: {
    creditNotes?: MockCreditNote[];
    remainingLines?: MockCreditNote['remainingLines'];
    coverageStatus?: 'NONE' | 'PARTIALLY_CREDITED' | 'FULLY_CREDITED';
  } = {},
) => ({
  creditNotes: overrides.creditNotes ?? [],
  remainingLines: overrides.remainingLines ?? [
    {
      originalItemId: 'invoice-item-1',
      originalQuantity: '2.000',
      originalNet: '100.00',
      originalTax: '20.00',
      remainingQuantity: '2.000',
      remainingNet: '100.00',
      remainingTax: '20.00',
      remainingGross: '120.00',
    },
  ],
  coverageStatus: overrides.coverageStatus ?? 'NONE',
  requests: [],
});

export const createMockListResponse = <T>(items: T[], total = items.length) => {
  const totalPages = Math.ceil(total / 10);

  return {
    data: items,
    meta: {
      total,
      page: 1,
      limit: 10,
      pageCount: totalPages,
      totalPages,
    },
  };
};

type MockAccountingExportPreview = {
  legalEntityId: string;
  dateFrom: string;
  dateTo: string;
  profileVersion: number;
  profileCode: string;
  previewHash: string;
  documentCount: number;
  rowCount: number;
  totals: Array<{
    account: string;
    taxRate: string;
    net: string;
    tax: string;
    gross: string;
  }>;
  blockers: Array<{ code: string; message: string }>;
  leftOut: {
    documentCount: number;
    grossTotal: string;
    documents: Array<{
      id: string;
      kind: string;
      number: string | null;
      date: string;
      grossTotal: string | null;
      code: string;
      message: string;
    }>;
  };
  overlaps: Array<{
    id: string;
    dateFrom: string;
    dateTo: string;
    createdAt: string;
    fileSha256: string;
    documentCount: number;
  }>;
  canGenerate: boolean;
};

export const createMockAccountingExportPreview = (
  overrides: Partial<MockAccountingExportPreview> = {},
): MockAccountingExportPreview => ({
  legalEntityId: 'legal-entity-1',
  dateFrom: '2026-01-01',
  dateTo: '2026-01-31',
  profileVersion: 2,
  profileCode: 'ACP-DATEV-DE-EUR-1',
  previewHash: 'preview-hash-abc',
  documentCount: 2,
  rowCount: 3,
  totals: [
    {
      account: '8400',
      taxRate: '19.00',
      net: '100.00',
      tax: '19.00',
      gross: '119.00',
    },
  ],
  blockers: [],
  leftOut: { documentCount: 0, grossTotal: '0.00', documents: [] },
  overlaps: [],
  canGenerate: true,
  ...overrides,
});

export const createMockAccountingExportRun = (
  overrides: Partial<{
    id: string;
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
    filename: string;
    sha256: string;
    documentCount: number;
    rowCount: number;
    byteLength: number;
    leftOutCount: number;
    leftOutGross: string;
    createdAt: string;
    createdByUserId: string | null;
    createdByName: string | null;
    profileCode: string | null;
    withdrawnAt: string | null;
    withdrawnReason: string | null;
    withdrawnByName: string | null;
  }> = {},
) => ({
  id: 'export-run-1',
  legalEntityId: 'legal-entity-1',
  dateFrom: '2026-01-01',
  dateTo: '2026-01-31',
  filename: 'EXTF_legal-entity-1_2026-01-01_2026-01-31_export-run-1.csv',
  sha256: 'abc123def4567890abc123def4567890abc123def4567890abc123def4567890',
  documentCount: 2,
  rowCount: 3,
  byteLength: 128,
  leftOutCount: 0,
  leftOutGross: '0.00',
  createdAt: '2026-09-21T12:00:00.000Z',
  withdrawnAt: null,
  withdrawnReason: null,
  withdrawnByName: null,
  createdByUserId: 'user-admin-1',
  createdByName: 'Ada Admin',
  profileCode: 'ACP-DATEV-DE-EUR-1',
  ...overrides,
});

export const createMockMarginRule = (overrides: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  name: 'Regel 1',
  priority: 1,
  brand_id: null,
  revenue_group_id: null,
  brand: null,
  revenue_group: null,
  cost_min: null,
  cost_max: null,
  markup_percent: '15',
  use_supplier_rrp: false,
  rounding: 'NONE',
  is_active: true,
  ...overrides,
});

export const createMockAgentProposal = (overrides: Record<string, unknown> = {}) => ({
  id: 'prop-1',
  tenant_id: 'test-tenant',
  trace_id: '11111111-1111-1111-1111-111111111111',
  action_type: 'sales_order.apply_discount',
  tier: 'PROPOSE',
  status: 'PENDING',
  payload_json: { agent_id: 'sales-agent', entity_type: 'SalesOrder', entity_id: 'so-123', amount_cents: 15000 },
  preview_json: { diff: '- 150.00 EUR discount' },
  decided_by: null,
  decided_at: null,
  reason: null,
  expires_at: '2030-10-11T12:00:00.000Z',
  created_at: '2030-10-04T12:00:00.000Z',
  updated_at: '2030-10-04T12:00:00.000Z',
  ...overrides,
});

// Typed against the hosted contract, so the mocks cannot drift from the real stocktake response.
export const createMockInventoryCountLine = (
  overrides: Partial<InventoryCountLine> = {},
): InventoryCountLine => ({
  id: 'count-line-1',
  catalogItemId: 'e42e7a83-92a2-5de2-b885-8761da9bb952',
  sku: 'FILTER-01',
  itemName: 'Oil Filter',
  unit: 'pcs',
  ean: null,
  oemNormalized: [],
  locationId: 'bin-1',
  locationCode: 'BIN-A1',
  expectedQtySnapshot: '10',
  unitCost: '5.00',
  unitCostSource: 'AVG',
  addedOnScanner: false,
  addedOnWeb: false,
  recountRequested: false,
  implausible: false,
  countedQty: null,
  onHandAtCount: null,
  bookingDifference: null,
  movedBetweenCountAndEntry: null,
  alreadyBookedByCountNumber: null,
  stagingOrderId: null,
  stagingOrderNumber: null,
  hasStagedParts: false,
  entries: [],
  ...overrides,
});

export const createMockInventoryCount = (
  overrides: Partial<InventoryCount> = {},
): InventoryCount => ({
  id: 'count-1',
  countNumber: 'IV-2026-0001',
  siteId: 'site-1',
  description: null,
  scope: 'SITE',
  rootLocationId: null,
  rootLocationCode: null,
  itemIds: [],
  effectiveDate: '2026-12-05',
  blindCount: false,
  status: 'DRAFT',
  version: 1,
  finishedCounterIds: [],
  openedAt: null,
  completedAt: null,
  postedAt: null,
  cancelledAt: null,
  cancelReason: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  createdByName: 'Ana Admin',
  openedByName: null,
  completedByName: null,
  postedByName: null,
  cancelledByName: null,
  lineCount: 0,
  countedLineCount: 0,
  lines: [],
  ...overrides,
});

export const createMockPublicEstimateView = (overrides: Record<string, unknown> = {}) => ({
  document: {
    estimate_number: 'KV-2026-0805',
    version: 1,
    issued_at: '2026-10-10T08:00:00.000Z',
    valid_from: '2026-10-10T08:00:00.000Z',
    valid_until: '2026-10-24T08:00:00.000Z',
    validity_days: 14,
    free_of_charge: false,
    price_display: 'GROSS',
  },
  seller: {
    name: 'Werkstatt Muster GmbH',
    address_street: 'Werkstraße 1',
    address_zip: '1010',
    address_city: 'Wien',
    phone: '+43 1 234567',
    country_iso: 'AT',
    vat_id: 'ATU00000000',
    tax_number: null,
  },
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Max',
    last_name: 'Mustermann',
    address_street: 'Beispielweg 2',
    address_zip: '1020',
    address_city: 'Wien',
    address_country: 'AT',
    vat_id: null,
  },
  vehicle: { make: 'Skoda', model: 'Octavia', plate: 'W-805-AT', vin: null, year: 2021 },
  order: { order_number: 'WO-2026-0805', odometer: 88000 },
  lines: [
    {
      type: 'PART',
      item_no: 'TYRE-205-55-16',
      description: 'Sommerreifen 205/55 R16',
      quantity: '2',
      unit_price: '110.00',
      tax_rate: '20.00',
      net: '220.00',
      tax: '44.00',
      gross: '264.00',
    },
  ],
  totals: { total_net: '220.00', total_tax: '44.00', total_gross: '264.00', tax_breakdown: [] },
  legal: {
    text_version: 'kv-legal-de-v1',
    text_sha256: 'abc',
    paragraphs: ['Dieser Kostenvoranschlag ist unverbindlich.'],
  },
  tyre_report: null,
  decision: null,
  online_order_available: true,
  ...overrides,
})

export type MockInvoiceDraftItem = {
  id: string
  sku?: string | null
  description: string
  quantity: string
  unit_price: string
  tax_rate: string
  line_total: string
}

/** A DRAFT sales invoice as the editor loads it (`/api/sales/invoices/:id`). */
export const createMockInvoiceDraft = (
  overrides: Partial<{ id: string; draft_number: string; items: MockInvoiceDraftItem[] }> = {},
) => ({
  id: 'inv-draft-1',
  invoice_number: null,
  draft_number: 'RE-D-1',
  status: 'DRAFT',
  sales_order_id: 'so-draft-1',
  customer_id: 'cust-draft-1',
  customer: { id: 'cust-draft-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', block_level: 'NONE' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  items: [
    { id: 'line-1', description: 'Bremsbeläge vorne', quantity: '2', unit_price: '50.5', tax_rate: '20', line_total: '101' },
    { id: 'line-2', description: 'Arbeitszeit', quantity: '1', unit_price: '80', tax_rate: '20', line_total: '80' },
  ],
  ...overrides,
})
