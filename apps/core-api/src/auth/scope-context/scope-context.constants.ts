export const SCOPE_CONTEXT_HEADER = 'X-ACP-Scope-Context';

/** Firebase ID-token lifetime bound referenced by ADR-0038 §3 / B1 (seconds). */
export const SCOPE_CONTEXT_ID_TOKEN_LIFETIME_SECONDS = 60 * 60;

export const SCOPE_CONTEXT_TOKEN_VERSION = 1;

export const SCOPE_CONTEXT_ECHO_PATHS = [
  '/api/credit-notes',
  '/api/credit-notes/capped-count',
  '/api/customers',
  '/api/customers/capped-count',
  '/api/inventory',
  '/api/inventory/capped-count',
  '/api/purchase-invoices',
  '/api/purchase-invoices/capped-count',
  '/api/purchase-orders',
  '/api/purchase-orders/capped-count',
  '/api/sales/invoices',
  '/api/sales/invoices/capped-count',
  '/api/sales-orders',
  '/api/sales-orders/capped-count',
  '/api/tyre-sets',
  '/api/tyre-sets/capped-count',
  '/api/vendors',
  '/api/vendors/capped-count',
  '/api/vehicles',
  '/api/vehicles/capped-count',
  '/api/vehicle-stock',
  '/api/vehicle-stock/capped-count',
  '/api/workshop/estimates',
  '/api/workshop/estimates/capped-count',
  '/api/workshop/orders',
  '/api/workshop/orders/capped-count',
] as const;

/** Echo paths whose plain GET is an offset list: the digest is echoed only in cursor mode. */
export const SCOPE_CONTEXT_CURSOR_LIST_PATHS = [
  '/api/credit-notes',
  '/api/customers',
  '/api/inventory',
  '/api/purchase-invoices',
  '/api/purchase-orders',
  '/api/sales/invoices',
  '/api/sales-orders',
  '/api/tyre-sets',
  '/api/vendors',
  '/api/vehicles',
  '/api/vehicle-stock',
  '/api/workshop/estimates',
  '/api/workshop/orders',
] as const;

export const SCOPE_CONTEXT_POLICY_OPERATION_IDS = [
  'CreditNotesController.list',
  'CreditNotesController.cappedCount',
  'PurchaseInvoiceController.findAll',
  'PurchaseInvoiceController.cappedCount',
  'PurchaseController.findAll',
  'PurchaseController.cappedCount',
  'TyreStorageController.list',
  'TyreStorageController.cappedCount',
  'VendorController.findAll',
  'VendorController.cappedCount',
  'CustomerController.findAll',
  'CustomerController.cappedCount',
  'InventoryController.findAll',
  'InventoryController.cappedCount',
  'SalesController.findAll',
  'SalesController.cappedCount',
  'SalesOrderController.findAll',
  'SalesOrderController.cappedCount',
  'VehicleController.findAll',
  'VehicleController.cappedCount',
  'VehicleStockController.list',
  'VehicleStockController.cappedCount',
  'WorkshopEstimateController.listPage',
  'WorkshopEstimateController.cappedCount',
  'WorkshopOrdersController.findAll',
  'WorkshopOrdersController.cappedCount',
] as const;
