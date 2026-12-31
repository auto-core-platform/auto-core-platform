/**
 * What a received invoice has to do with our vendors and bills (AUT-4302). The detail page, the draft
 * and attaching read it here, so all three ask for the same confirmations.
 */
import { NotFoundException } from '@nestjs/common';
import {
  type Prisma,
  type PurchaseInvoiceStatus,
  type SupplierEInvoiceReceipt,
} from '@prisma/client';
import {
  ACTIVE_BILL_WHERE,
  compareBankAccounts,
  findActiveBillOfReceipt,
  findBillOfSameReference,
  readEInvoiceAmounts,
} from '../../purchase/purchase-invoice-e-invoice.js';
import { normalizeVendorInvoiceNumber } from '../../purchase/purchase-invoice.helpers.js';
import type {
  SupplierEInvoiceFinding,
  SupplierEInvoiceFindingCode,
} from './supplier-e-invoice-rules.js';
import {
  findSellerMismatch,
  loadSellerVendors,
  type SellerVendors,
} from './supplier-e-invoice-vendor.js';
import { normalizeVendorVatId } from '../../vendor/vendor-tax-identity.validation.js';

export const CONFIRM_CODES = [
  'RECIPIENT_MISMATCH',
  'REFERENCE_CONFLICT',
  'PREPAID_AMOUNT',
  'SELLER_MISMATCH',
  'SELLER_UNPROVEN',
] as const;

export type ConfirmCode = (typeof CONFIRM_CODES)[number];

const VENDOR_SELECT = {
  id: true,
  name: true,
  vat_id: true,
  iban: true,
  payment_term_days: true,
  skonto_days: true,
  skonto_percent: true,
} satisfies Prisma.VendorSelect;

export type RelatedVendor = Prisma.VendorGetPayload<{
  select: typeof VENDOR_SELECT;
}>;

export const ATTACH_BILL_SELECT = {
  id: true,
  vendor_id: true,
  vendor: { select: { name: true, vat_id: true } },
  vendor_invoice_number: true,
  vendor_invoice_number_normalized: true,
  status: true,
  invoice_date: true,
  total_amount: true,
  legal_entity_id: true,
  reverses_invoice_id: true,
  supplier_e_invoice_receipt_id: true,
} satisfies Prisma.PurchaseInvoiceSelect;

type AttachBill = Prisma.PurchaseInvoiceGetPayload<{
  select: typeof ATTACH_BILL_SELECT;
}>;

type ExistingBill = {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorInvoiceNumber: string;
  status: PurchaseInvoiceStatus;
  invoiceDate: string;
  totalAmount: string;
  attachable: boolean;
};

export type EInvoiceRelations = {
  activeBillId: string | null;
  sellers: SellerVendors;
  /** The vendor of the active bill, else the chosen one, else the suggested one. */
  vendor: RelatedVendor | null;
  sameSellerVendorIds: string[];
  sellerMismatch: ReturnType<typeof findSellerMismatch>;
  bankMismatch: ReturnType<typeof compareBankAccounts>;
  prepaidAmount: string | null;
  payableAmount: string | null;
  existingBill: ExistingBill | null;
  draftConfirmations: ConfirmCode[];
  attachConfirmations: ConfirmCode[];
};

/** Written only by the check service, in this shape. */
export const findingsOf = (
  receipt: Pick<SupplierEInvoiceReceipt, 'findings'>,
): SupplierEInvoiceFinding[] =>
  receipt.findings as unknown as SupplierEInvoiceFinding[];

const hasFinding = (
  receipt: Pick<SupplierEInvoiceReceipt, 'findings'>,
  code: SupplierEInvoiceFindingCode,
): boolean => findingsOf(receipt).some((finding) => finding.code === code);

/** Errors that a person may overrule; the others need another file. */
const CONFIRMABLE_ERRORS = [
  'RECIPIENT_MISMATCH',
  'REFERENCE_CONFLICT',
] as const satisfies readonly ConfirmCode[];

const confirmableErrors = (receipt: SupplierEInvoiceReceipt): ConfirmCode[] =>
  CONFIRMABLE_ERRORS.filter((code) => hasFinding(receipt, code));

export function isDraftable(receipt: SupplierEInvoiceReceipt): boolean {
  return (
    ['VALID', 'NEEDS_REVIEW'].includes(receipt.status) &&
    receipt.content !== null &&
    receipt.invoice_number !== null &&
    receipt.issue_date !== null &&
    findingsOf(receipt).every(
      ({ code, severity }) =>
        severity === 'warning' ||
        CONFIRMABLE_ERRORS.some((confirmable) => confirmable === code),
    )
  );
}

function draftConfirmations(
  receipt: SupplierEInvoiceReceipt,
  vendor: Pick<RelatedVendor, 'vat_id'> | null,
): ConfirmCode[] {
  const isMismatch =
    vendor !== null && findSellerMismatch(receipt.seller_vat_id, vendor);
  return [
    ...confirmableErrors(receipt),
    ...(hasFinding(receipt, 'PREPAID_AMOUNT')
      ? (['PREPAID_AMOUNT'] as const)
      : []),
    ...(isMismatch ? (['SELLER_MISMATCH'] as const) : []),
  ];
}

export function attachConfirmations(
  receipt: SupplierEInvoiceReceipt,
  vendor: Pick<RelatedVendor, 'vat_id'>,
): ConfirmCode[] {
  const isProven =
    normalizeVendorVatId(receipt.seller_vat_id) !== null &&
    normalizeVendorVatId(vendor.vat_id) !== null;
  return [
    ...confirmableErrors(receipt),
    ...(isProven ? [] : (['SELLER_UNPROVEN'] as const)),
  ];
}

/**
 * Whether a bill can take over this file at all; confirmations are asked for separately. A receipt from
 * before AUT-4302 has no content: its currency, type and bank accounts were never checked.
 */
export function isAttachableReceipt(receipt: SupplierEInvoiceReceipt): boolean {
  return (
    !['VALIDATION_PENDING', 'NO_E_INVOICE'].includes(receipt.status) &&
    receipt.content !== null &&
    receipt.invoice_number !== null &&
    !hasFinding(receipt, 'CREDIT_NOTE') &&
    !hasFinding(receipt, 'FOREIGN_CURRENCY')
  );
}

/** The bill must be active: the caller has read it with ACTIVE_BILL_WHERE. */
export function isBillOfReceipt(
  receipt: SupplierEInvoiceReceipt,
  bill: AttachBill,
): boolean {
  return (
    bill.reverses_invoice_id === null &&
    bill.supplier_e_invoice_receipt_id === null &&
    (bill.legal_entity_id ?? receipt.legal_entity_id) ===
      receipt.legal_entity_id &&
    normalizeVendorInvoiceNumber(bill.vendor_invoice_number) ===
      normalizeVendorInvoiceNumber(receipt.invoice_number ?? '') &&
    findSellerMismatch(receipt.seller_vat_id, bill.vendor) === null
  );
}

type RelationReader = Pick<
  Prisma.TransactionClient,
  'vendor' | 'purchaseInvoice'
>;

/** `chosenVendorId`: another vendor than the suggested one; 404 when the tenant has no such vendor. */
export async function loadEInvoiceRelations(
  db: RelationReader,
  receipt: SupplierEInvoiceReceipt,
  chosenVendorId?: string,
): Promise<EInvoiceRelations> {
  const { tenant_id: tenantId } = receipt;
  const activeBill = await loadActiveBill(db, tenantId, receipt.id);
  const { sellers, sameReferenceVendorId } = activeBill
    ? sellersOfBill(activeBill.vendor_id)
    : await searchSellers(db, receipt);
  const chosen = chosenVendorId
    ? await requireVendor(db, tenantId, chosenVendorId)
    : null;
  const vendorId =
    activeBill?.vendor_id ?? chosen?.id ?? sellers.suggestedVendorId;
  const vendor = vendorId ? await requireVendor(db, tenantId, vendorId) : null;
  const sameSellerVendorIds = [
    ...new Set(
      [...sellers.sellerVendorIds, vendorId, sameReferenceVendorId].filter(
        (id): id is string => id !== null,
      ),
    ),
  ].sort();
  const bill = activeBill
    ? null
    : await findExistingBill(db, receipt, sameSellerVendorIds, vendorId);
  const amounts = readEInvoiceAmounts(receipt.content);
  return {
    activeBillId: activeBill?.id ?? null,
    sellers,
    vendor,
    sameSellerVendorIds,
    sellerMismatch: vendor && findSellerMismatch(receipt.seller_vat_id, vendor),
    bankMismatch:
      vendor && compareBankAccounts(amounts.payeeIbans, vendor.iban),
    prepaidAmount: amounts.prepaidAmount,
    payableAmount: amounts.payableAmount,
    existingBill: bill && toExistingBill(receipt, bill),
    draftConfirmations: draftConfirmations(receipt, vendor),
    attachConfirmations: bill ? attachConfirmations(receipt, bill.vendor) : [],
  };
}

type SellerSearch = {
  sellers: SellerVendors;
  /** The vendor of the bill of an e-invoice with the same reference. */
  sameReferenceVendorId: string | null;
};

/** The bill already names the vendor, so all vendors and bills need not be read. */
const sellersOfBill = (vendorId: string): SellerSearch => ({
  sellers: {
    suggestion: 'ONE',
    suggestedVendorId: vendorId,
    isProvenByVatId: false,
    sellerVendorIds: [vendorId],
  },
  sameReferenceVendorId: null,
});

async function searchSellers(
  db: RelationReader,
  receipt: SupplierEInvoiceReceipt,
): Promise<SellerSearch> {
  const [sellers, bill] = await Promise.all([
    loadSellerVendors(db, receipt),
    findBillOfSameReference(db, receipt),
  ]);
  return { sellers, sameReferenceVendorId: bill?.vendor_id ?? null };
}

async function loadActiveBill(
  db: RelationReader,
  tenantId: string,
  receiptId: string,
): Promise<{ id: string; vendor_id: string } | null> {
  const active = await findActiveBillOfReceipt(db, tenantId, receiptId);
  return active
    ? db.purchaseInvoice.findFirst({
        where: { id: active.id, tenant_id: tenantId },
        select: { id: true, vendor_id: true },
      })
    : null;
}

async function requireVendor(
  db: RelationReader,
  tenantId: string,
  id: string,
): Promise<RelatedVendor> {
  const vendor = await db.vendor.findFirst({
    where: { id, tenant_id: tenantId },
    select: VENDOR_SELECT,
  });
  if (!vendor) throw new NotFoundException('Vendor not found');
  return vendor;
}

/** A bill of the chosen vendor comes first, then the oldest one. */
async function findExistingBill(
  db: RelationReader,
  receipt: SupplierEInvoiceReceipt,
  vendorIds: string[],
  vendorId: string | null,
): Promise<AttachBill | null> {
  if (!receipt.invoice_number || vendorIds.length === 0) return null;
  const bills = await db.purchaseInvoice.findMany({
    where: {
      ...ACTIVE_BILL_WHERE,
      tenant_id: receipt.tenant_id,
      vendor_id: { in: vendorIds },
      vendor_invoice_number_normalized: normalizeVendorInvoiceNumber(
        receipt.invoice_number,
      ),
    },
    select: ATTACH_BILL_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return bills.find((bill) => bill.vendor_id === vendorId) ?? bills[0] ?? null;
}

const toExistingBill = (
  receipt: SupplierEInvoiceReceipt,
  bill: AttachBill,
): ExistingBill => ({
  id: bill.id,
  vendorId: bill.vendor_id,
  vendorName: bill.vendor.name,
  vendorInvoiceNumber: bill.vendor_invoice_number,
  status: bill.status,
  invoiceDate: bill.invoice_date.toISOString().slice(0, 10),
  totalAmount: bill.total_amount.toFixed(2),
  attachable: isAttachableReceipt(receipt) && isBillOfReceipt(receipt, bill),
});
