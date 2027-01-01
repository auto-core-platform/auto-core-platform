/**
 * Query-key prefixes the realtime sync invalidates (AUT-2508). They are literals instead of the key factories of the
 * api modules, because importing those would pull whole api modules into the startup bundle. The test next to this
 * file asserts they stay equal to the factories.
 */
export const EMPLOYEE_ROOT = ['employees'] as const
export const LOANER_ROOT = ['loaner'] as const
export const BANK_RECONCILIATION_ROOT = ['bank-reconciliation'] as const
export const LEGACY_OPEN_ITEMS_ROOT = ['legacy-open-items'] as const
export const RECEIVABLES_ROOT = ['receivables'] as const
export const REVENUE_GROUPS_ROOT = ['finance', 'revenue-groups'] as const
export const LOCATION_ROOT = ['locations'] as const
export const INVENTORY_COUNT_ROOT = ['inventory-counts'] as const
export const BAY_ROOT = ['bays'] as const
export const SITE_ROOT = ['sites'] as const
/** AUT-4689: refreshed when a cancelled order credits its down payments. */
export const CREDIT_NOTES_ROOT = ['credit-notes'] as const
export const DOWN_PAYMENTS_ROOT = ['down-payments'] as const
export const INVOICES_ROOT = ['invoices'] as const
export const DUNNING_ROOT = ['dunning'] as const
/** AUT-4541: refreshed when a credit note opens or closes the deliveries of a collective invoice. */
export const SALES_ORDERS_ROOT = ['sales-orders'] as const
