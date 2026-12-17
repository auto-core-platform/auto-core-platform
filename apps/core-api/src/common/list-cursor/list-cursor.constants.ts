/** Versioned opaque list cursor payload (ADR-0035). */
export const LIST_CURSOR_VERSION = 3 as const;
export const UNSCOPED_LIST_CURSOR_VERSION = 1 as const;

/** Stable endpoint identifiers bound into every cursor. */
export const LIST_CURSOR_ENDPOINT = {
  vehicleStock: 'vehicle-stock',
  inventory: 'inventory',
  inventoryHistory: 'inventory-history',
  invoices: 'invoices',
  creditNotes: 'credit-notes',
  purchaseInvoices: 'purchase-invoices',
  purchaseOrders: 'purchase-orders',
  vendors: 'vendors',
  tyreSets: 'tyre-sets',
  inventoryCounts: 'inventory-counts',
  gewaehrleistungDue: 'gewaehrleistung-due',
  salesOrders: 'sales-orders',
  workshopOrders: 'workshop-orders',
  workshopEstimates: 'workshop-estimates',
  customers: 'customers',
  vehicles: 'vehicles',
  bankTransactions: 'bank-transactions',
  bankStatementImports: 'bank-statement-imports',
  receivables: 'receivables',
  receivableCustomers: 'receivable-customers',
} as const;

export type ListCursorEndpointId =
  (typeof LIST_CURSOR_ENDPOINT)[keyof typeof LIST_CURSOR_ENDPOINT];

export const LIST_CURSOR_INVALID_CODE = 'LIST_CURSOR_INVALID' as const;
export const LIST_CURSOR_SORT_UNSUPPORTED_CODE =
  'LIST_CURSOR_SORT_UNSUPPORTED' as const;
export const LIST_CURSOR_STOCK_FILTER_REQUIRED_CODE =
  'LIST_CURSOR_STOCK_FILTER_REQUIRED' as const;
export const LIST_CURSOR_PARAM_FORBIDDEN_CODE =
  'LIST_CURSOR_PARAM_FORBIDDEN' as const;
export const LIST_PARAMS_UNSUPPORTED_CODE = 'LIST_PARAMS_UNSUPPORTED' as const;
export const LIST_STATUS_INVALID_CODE = 'LIST_STATUS_INVALID' as const;
export const LIST_LIMIT_INVALID_CODE = 'LIST_LIMIT_INVALID' as const;
export const LIST_PAGE_INVALID_CODE = 'LIST_PAGE_INVALID' as const;

export const LIST_COUNT_CAP = 1000 as const;
export const LIST_COUNT_PROBE_TAKE = 1001 as const;

/** Global list page ceiling; vehicle stock uses {@link VEHICLE_STOCK_LIST_LIMIT_MAX}. */
export const GLOBAL_LIST_LIMIT_MAX = 100 as const;
export const VEHICLE_STOCK_LIST_LIMIT_MAX = 50 as const;
