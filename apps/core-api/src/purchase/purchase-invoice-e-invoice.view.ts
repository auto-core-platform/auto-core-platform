import type { Prisma } from '@prisma/client';

import {
  compareBankAccounts,
  readEInvoiceAmounts,
} from './purchase-invoice-e-invoice.js';
import {
  eInvoiceTotalDifference,
  type EInvoiceNetLine,
} from './purchase-invoice-rounding.js';

type LinkedBill = {
  total_amount: Prisma.Decimal;
  supplier_e_invoice_receipt_id: string | null;
  vendor: { iban: string | null };
  lines: EInvoiceNetLine[];
  supplier_e_invoice_receipt: {
    grand_total: Prisma.Decimal | null;
    content: Prisma.JsonValue;
  } | null;
};

/**
 * AUT-4302: totals and warnings of the linked e-invoice, computed from the bill's own data, so a person
 * without a site in the receiving company sees them too. The file itself stays closed.
 */
function eInvoiceDetail(bill: LinkedBill) {
  const receipt = bill.supplier_e_invoice_receipt;
  if (!receipt || !bill.supplier_e_invoice_receipt_id) return null;
  const amounts = readEInvoiceAmounts(receipt.content);
  const total = eInvoiceTotalDifference(bill, bill.lines, receipt);
  const bank = compareBankAccounts(amounts.payeeIbans, bill.vendor.iban);
  return {
    receipt_id: bill.supplier_e_invoice_receipt_id,
    file_total: total.fileTotal?.toFixed(2) ?? null,
    difference: total.difference?.toFixed(2) ?? null,
    difference_kind: total.kind,
    prepaid_amount: amounts.prepaidAmount,
    payable_amount: amounts.payableAmount,
    bank_mismatch: bank && {
      vendor_iban: bank.vendorIban,
      unknown_ibans: bank.unknownIbans,
    },
  };
}

/** Replaces the joined receipt by the `e_invoice` block of the bill detail. */
export function withEInvoiceDetail<T extends LinkedBill>(bill: T) {
  const { supplier_e_invoice_receipt: _receipt, ...rest } = bill;
  void _receipt;
  return { ...rest, e_invoice: eInvoiceDetail(bill) };
}
