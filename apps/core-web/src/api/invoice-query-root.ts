/** Apart from sales.ts so that customers.ts can use it without pulling that module into the startup bundle. */
export const INVOICE_QUERY_ROOT = ['invoices'] as const
