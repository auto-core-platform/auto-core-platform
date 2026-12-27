import { InvoiceTaxCase, type Customer, type Invoice } from '@prisma/client';
import { assertCustomerComplete } from './invoice-snapshot-v2.helpers.js';
import {
  assertWithinSmallAmountLimit,
  type SmallAmountSeller,
} from './small-amount-invoice.js';

/**
 * The recipient an issued invoice needs: a complete customer, or, for a sales order of the walk-in customer
 * without a tax-free case, a total within the small-amount limit (AUT-3368).
 */
export function assertInvoiceRecipient(
  seller: SmallAmountSeller,
  invoice: Pick<Invoice, 'sales_order_id' | 'tax_case' | 'total_gross'> & {
    customer: Customer;
  },
): void {
  const walkInSale =
    invoice.customer.is_walk_in &&
    Boolean(invoice.sales_order_id) &&
    (invoice.tax_case ?? InvoiceTaxCase.DOMESTIC) === InvoiceTaxCase.DOMESTIC;
  if (!walkInSale) {
    assertCustomerComplete(invoice.customer);
    return;
  }
  assertWithinSmallAmountLimit(seller, invoice.total_gross);
}
