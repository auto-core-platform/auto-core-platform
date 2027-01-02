import { OPERATION_TABLE } from '../permissions/operation-table.js';

/**
 * Roles that may read the list of a record type (AUT-2941). Search providers take
 * their `allowedRoles` from the list operation instead of keeping an own role list,
 * so a role that may open a list also finds its records in the global search.
 */
export function listReadRoles(operationKey: string): readonly string[] {
  const entry = OPERATION_TABLE[operationKey];
  if (!entry || entry.kind !== 'protected') {
    throw new Error(`Search: "${operationKey}" is not a protected operation`);
  }
  return entry.legacy;
}

/** Search type -> list operation whose legacy roles gate the provider. */
export const SEARCH_READ_OPERATIONS = {
  customer: 'CustomerController.findAll',
  vehicle: 'VehicleController.findAll',
  stock_vehicle: 'VehicleStockController.list',
  tyre_set: 'TyreStorageController.list',
  workshop_order: 'WorkshopOrdersController.findAll',
  booking_request: 'OnlineBookingRequestsController.list',
  estimate: 'WorkshopEstimateController.list',
  sales_order: 'SalesOrderController.findAll',
  invoice: 'SalesController.findAll',
  credit_note: 'CreditNotesController.list',
  legacy_open_item: 'LegacyOpenItemController.list',
  part: 'InventoryController.findAll',
  labor_operation: 'LaborController.listOperations',
  vendor: 'VendorController.findAll',
  purchase_order: 'PurchaseController.findAll',
  purchase_invoice: 'PurchaseInvoiceController.findAll',
  stock_transfer: 'StockTransferController.list',
  inventory_count: 'InventoryCountController.list',
} as const;

/** Types that keep an explicit role list, with the reason no list operation can gate them. */
export const SEARCH_ROLE_EXEMPTIONS = {
  mechanic_task: 'TECH-only own tasks; no back-office list operation',
  appointment: 'calendar view of workshop orders; no list operation of its own',
  vehicle_sale: 'no list operation (only findOne); stays back-office with DEMO',
  vehicle_notice:
    'search is back-office only; the list is open to TECH for the workshop flow',
  employee: 'OWNER/ADMIN directory data; no list operation mirrored',
  user: 'OWNER/ADMIN directory data; no list operation mirrored',
  legal_entity: 'OWNER/ADMIN master data; no list operation mirrored',
  site: 'OWNER/ADMIN master data; no list operation mirrored',
} as const;

/** Types without a list operation that a custom role reads all the same, by the permission of the record. */
const CUSTOM_ROLE_TYPE_PERMISSIONS: Readonly<Record<string, string>> = {
  appointment: 'workshop.planner.read',
  vehicle_notice: 'vehicle.notice.read',
  vehicle_sale: 'vehicle_sale.read',
};

/** AUT-4919: whether the permissions of a custom role open this record type; a custom role has no role name. */
export function customRoleMayRead(
  type: string,
  permissions: ReadonlySet<string>,
): boolean {
  const key = (SEARCH_READ_OPERATIONS as Record<string, string>)[type];
  const entry = key ? OPERATION_TABLE[key] : undefined;
  if (entry?.kind === 'protected') {
    return entry.permissions.every((permission) => permissions.has(permission));
  }
  return permissions.has(CUSTOM_ROLE_TYPE_PERMISSIONS[type] ?? '');
}
