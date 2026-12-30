import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  type PurchaseTaxCode,
  type SupplierEInvoiceReceipt,
  type SupplierEInvoiceStatus,
} from '@prisma/client';

import { maskIban } from '../vendor/vendor-bank.js';
import {
  lockVendorBillNumbers,
  normalizeVendorInvoiceNumber,
} from './purchase-invoice.helpers.js';
import { lockSingleTenantTableRow } from './purchase-lock.helpers.js';

/**
 * AUT-4302: a bill that counts: not cancelled and not reversed by a counter-entry. A received e-invoice has
 * at most one such bill; cancelled and reversed bills keep their link as history.
 */
export const ACTIVE_BILL_WHERE = {
  // A cancelled bill frees its number for the corrected re-entry (AUT-1539).
  status: { not: PurchaseInvoiceStatus.CANCELLED },
  // A bill reversed by a counter-entry frees its number too (AUT-2878).
  reversals: { none: { status: { not: PurchaseInvoiceStatus.CANCELLED } } },
} satisfies Prisma.PurchaseInvoiceWhereInput;

/** VAT group of the file (EN 16931 BG-23), added up per tax code and rate. Amounts are decimal strings. */
export type EInvoiceTaxGroup = {
  taxCode: PurchaseTaxCode;
  taxRate: string;
  net: string;
  tax: string;
};

/** The received e-invoice a new bill is made from. */
export type EInvoiceBillOrigin = {
  receiptId: string;
  /** Status the draft was built from; a repeated check meanwhile rejects the draft. */
  expectedStatus?: SupplierEInvoiceStatus;
  /** All vendor records of the same seller, for the check for an existing bill. */
  sameSellerVendorIds: string[];
  onCreated?: (tx: Prisma.TransactionClient, billId: string) => Promise<void>;
};

type BankMismatch = {
  vendorIban: string | null;
  unknownIbans: string[];
};

/** The active bill of a received e-invoice, or null. */
export async function findActiveBillOfReceipt(
  client: Pick<Prisma.TransactionClient, 'purchaseInvoice'>,
  tenantId: string,
  receiptId: string,
): Promise<{ id: string } | null> {
  return client.purchaseInvoice.findFirst({
    where: {
      tenant_id: tenantId,
      supplier_e_invoice_receipt_id: receiptId,
      ...ACTIVE_BILL_WHERE,
    },
    select: { id: true },
  });
}

/**
 * The active bill of an e-invoice with the same supplier reference, or null. Only the later receipt points
 * at the earlier one, so both directions are read.
 */
export async function findBillOfSameReference(
  client: Pick<Prisma.TransactionClient, 'purchaseInvoice'>,
  receipt: Pick<
    SupplierEInvoiceReceipt,
    'id' | 'tenant_id' | 'conflicting_receipt_id'
  >,
): Promise<{ id: string; vendor_id: string } | null> {
  const ids = [
    receipt.id,
    ...(receipt.conflicting_receipt_id ? [receipt.conflicting_receipt_id] : []),
  ];
  return client.purchaseInvoice.findFirst({
    where: {
      ...ACTIVE_BILL_WHERE,
      tenant_id: receipt.tenant_id,
      supplier_e_invoice_receipt: {
        OR: [{ id: { in: ids } }, { conflicting_receipt_id: { in: ids } }],
      },
    },
    select: { id: true, vendor_id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

/**
 * Locks a received e-invoice for the bill that is about to be linked and returns it as read under the lock.
 *
 * Lock order of every path that links or changes such a bill: bill row, vendor bill number(s) sorted by
 * vendor, receipt row, then finance settings and order items as before. Only the lock keeps "one active bill
 * per receipt" true, so the reads must stay separate statements after it.
 */
export async function claimEInvoiceReceipt(
  tx: Prisma.TransactionClient,
  claim: {
    tenantId: string;
    receiptId: string;
    expectedStatus?: SupplierEInvoiceStatus;
  },
): Promise<SupplierEInvoiceReceipt> {
  const { tenantId, receiptId, expectedStatus } = claim;
  await lockSingleTenantTableRow(
    tx,
    'supplier_e_invoice_receipts',
    tenantId,
    receiptId,
  );
  const receipt = await tx.supplierEInvoiceReceipt.findFirst({
    where: { id: receiptId, tenant_id: tenantId },
  });
  if (!receipt) throw new NotFoundException('Supplier e-invoice not found');
  if (
    (expectedStatus !== undefined && receipt.status !== expectedStatus) ||
    (await findActiveBillOfReceipt(tx, tenantId, receiptId))
  ) {
    throw new ConflictException({
      code: 'SUPPLIER_E_INVOICE_ALREADY_USED',
      message: 'This e-invoice was changed or linked to a bill meanwhile.',
    });
  }
  return receipt;
}

function assertNoBill(bill: { id: string } | null): void {
  if (!bill) return;
  throw new ConflictException({
    code: 'SUPPLIER_E_INVOICE_BILL_EXISTS',
    message: 'There is already a bill for this e-invoice.',
    purchaseInvoiceId: bill.id,
  });
}

/**
 * Takes a received e-invoice for a new bill. The bill number must be free for every vendor record of the
 * seller, and no other e-invoice with the same reference may have an active bill.
 */
export async function claimReceiptForNewBill(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bill: { vendorId: string; vendorInvoiceNumber: string },
  origin: EInvoiceBillOrigin,
): Promise<void> {
  const vendorIds = [
    ...new Set([bill.vendorId, ...origin.sameSellerVendorIds]),
  ].sort();
  for (const vendorId of vendorIds) {
    await lockVendorBillNumbers(tx, tenantId, vendorId);
  }
  assertNoBill(
    await tx.purchaseInvoice.findFirst({
      where: {
        tenant_id: tenantId,
        vendor_id: { in: vendorIds },
        vendor_invoice_number_normalized: normalizeVendorInvoiceNumber(
          bill.vendorInvoiceNumber,
        ),
        ...ACTIVE_BILL_WHERE,
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
  const receipt = await claimEInvoiceReceipt(tx, { tenantId, ...origin });
  assertNoBill(await findBillOfSameReference(tx, receipt));
}

const compactIban = (iban: string | null | undefined): string =>
  (iban ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * Bank accounts in the file that are not the vendor's stored one, masked. Null when all are known or the
 * file names none. A list with known and unknown accounts is a mismatch too.
 */
export function compareBankAccounts(
  fileIbans: readonly string[],
  vendorIban: string | null | undefined,
): BankMismatch | null {
  const known = compactIban(vendorIban);
  const unknown = [...new Set(fileIbans.map(compactIban))].filter(
    (iban) => iban !== '' && iban !== known,
  );
  if (unknown.length === 0) return null;
  return {
    vendorIban: known ? maskIban(known) : null,
    unknownIbans: unknown.map(maskIban),
  };
}

type EInvoiceAmounts = {
  taxGroups: EInvoiceTaxGroup[];
  payeeIbans: string[];
  prepaidAmount: string | null;
  payableAmount: string | null;
};

/** What a bill needs from `SupplierEInvoiceReceipt.content`; the e-invoice module writes it. */
export function readEInvoiceAmounts(
  content: Prisma.JsonValue | undefined,
): EInvoiceAmounts {
  const stored = (content ?? {}) as unknown as Partial<EInvoiceAmounts>;
  return {
    taxGroups: stored.taxGroups ?? [],
    payeeIbans: stored.payeeIbans ?? [],
    prepaidAmount: stored.prepaidAmount ?? null,
    payableAmount: stored.payableAmount ?? null,
  };
}
