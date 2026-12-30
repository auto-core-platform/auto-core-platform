import { ConflictException } from '@nestjs/common';

import type { LineInput } from './purchase-invoice.helpers.js';

type StoredLine = {
  e_invoice_line_no: number | null;
  assignment_open: boolean;
};

/**
 * AUT-4302: an item keeps its number in the file only when the stored lines have that number (a split line
 * repeats it). Without a choice in the request an open assignment stays open; an order line closes it.
 * Without stored numbers both fields are dropped.
 */
export function carryOverEInvoiceLines<T extends LineInput>(
  items: T[],
  stored: readonly StoredLine[],
): T[] {
  const openByNumber = new Map<number, boolean>();
  for (const line of stored) {
    if (line.e_invoice_line_no == null) continue;
    const open = openByNumber.get(line.e_invoice_line_no) ?? false;
    openByNumber.set(line.e_invoice_line_no, open || line.assignment_open);
  }
  return items.map((item) => {
    const storedOpen = openByNumber.get(item.eInvoiceLineNo ?? 0);
    if (storedOpen === undefined) {
      return { ...item, eInvoiceLineNo: undefined, assignmentOpen: undefined };
    }
    return { ...item, assignmentOpen: item.assignmentOpen ?? storedOpen };
  });
}

/** Company of the received e-invoice, or null for a bill without one. */
type LinkedReceipt = { legal_entity_id: string } | null | undefined;

function fieldLocked(): ConflictException {
  return new ConflictException({
    code: 'PURCHASE_INVOICE_E_INVOICE_FIELD_LOCKED',
    message:
      'Supplier, bill number and company come from the e-invoice and cannot be changed.',
  });
}

/** A linked bill belongs to the company that received the file, also when it had none before. */
export function assertEInvoiceCompany(
  receipt: LinkedReceipt,
  legalEntityId: string | null,
): void {
  if (receipt && legalEntityId && legalEntityId !== receipt.legal_entity_id) {
    throw fieldLocked();
  }
}

/** Supplier and number of a linked bill are fixed. */
export function assertEInvoiceHead(
  bill: {
    vendor_id: string;
    vendor_invoice_number: string;
    supplier_e_invoice_receipt?: LinkedReceipt;
  },
  change: { vendorId: string; vendorInvoiceNumber: string },
): void {
  if (!bill.supplier_e_invoice_receipt) return;
  if (
    change.vendorId !== bill.vendor_id ||
    change.vendorInvoiceNumber.trim() !== bill.vendor_invoice_number.trim()
  ) {
    throw fieldLocked();
  }
}
