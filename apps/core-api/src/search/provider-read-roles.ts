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
  invoice: 'SalesController.findAll',
  credit_note: 'CreditNotesController.list',
  customer: 'CustomerController.findAll',
  purchase_invoice: 'PurchaseInvoiceController.findAll',
  vendor: 'VendorController.findAll',
  sales_order: 'SalesOrderController.findAll',
  workshop_order: 'WorkshopOrdersController.findAll',
} as const;
