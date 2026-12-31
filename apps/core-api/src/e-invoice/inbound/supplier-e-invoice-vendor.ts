/**
 * Which vendor sent a received invoice (AUT-4302). Only the VAT ID, else the tax number, never the
 * name. No vendor is created or changed.
 */
import {
  type Prisma,
  PurchaseInvoiceStatus,
  type SupplierEInvoiceReceipt,
  type Vendor,
} from '@prisma/client';
import { ACTIVE_BILL_WHERE } from '../../purchase/purchase-invoice-e-invoice.js';
import { normalizeVendorVatId } from '../../vendor/vendor-tax-identity.validation.js';

type VendorSuggestion = 'ONE' | 'NONE' | 'SEVERAL';

export type SellerVendors = {
  suggestion: VendorSuggestion;
  /** Only for ONE. */
  suggestedVendorId: string | null;
  /** False for a tax number: it is an unchecked claim, so nothing is drafted from it alone. */
  isProvenByVatId: boolean;
  /** Every vendor record of this seller, also inactive ones, for the search for an existing bill. */
  sellerVendorIds: string[];
};

type VendorIdentity = Pick<Vendor, 'id' | 'is_active' | 'vat_id'>;

export function suggestVendor(
  sellerVatId: string | null,
  vendors: readonly VendorIdentity[],
  /** Vendors of booked bills with the tax number of the file. */
  taxNumberVendors: readonly VendorIdentity[],
): SellerVendors {
  const vatId = normalizeVendorVatId(sellerVatId);
  const sameVatId = vatId
    ? vendors.filter((vendor) => normalizeVendorVatId(vendor.vat_id) === vatId)
    : [];
  // An unknown VAT ID is not replaced by the weaker tax number.
  const hits = idsOf(
    (vatId ? sameVatId : taxNumberVendors).filter((vendor) => vendor.is_active),
  );
  return {
    suggestion:
      hits.length === 0 ? 'NONE' : hits.length === 1 ? 'ONE' : 'SEVERAL',
    suggestedVendorId: hits.length === 1 ? hits[0] : null,
    isProvenByVatId: vatId !== null,
    sellerVendorIds: idsOf([...sameVatId, ...taxNumberVendors]),
  };
}

const idsOf = (vendors: readonly VendorIdentity[]): string[] => [
  ...new Set(vendors.map((vendor) => vendor.id)),
];

/** Both VAT IDs when the file and the vendor have one and they differ. */
export function findSellerMismatch(
  sellerVatId: string | null,
  vendor: Pick<Vendor, 'vat_id'>,
): { fileVatId: string; vendorVatId: string } | null {
  const fileVatId = normalizeVendorVatId(sellerVatId);
  const vendorVatId = normalizeVendorVatId(vendor.vat_id);
  return fileVatId && vendorVatId && fileVatId !== vendorVatId
    ? { fileVatId, vendorVatId }
    : null;
}

type VendorReader = Pick<
  Prisma.TransactionClient,
  'vendor' | 'purchaseInvoice'
>;

const IDENTITY_SELECT = { id: true, is_active: true, vat_id: true } as const;

export async function loadSellerVendors(
  db: VendorReader,
  receipt: Pick<
    SupplierEInvoiceReceipt,
    'id' | 'tenant_id' | 'seller_vat_id' | 'seller_tax_number'
  >,
): Promise<SellerVendors> {
  const [vendors, taxNumberVendors] = await Promise.all([
    receipt.seller_vat_id
      ? db.vendor.findMany({
          where: { tenant_id: receipt.tenant_id, vat_id: { not: null } },
          select: IDENTITY_SELECT,
          orderBy: { id: 'asc' },
        })
      : [],
    loadTaxNumberVendors(db, receipt),
  ]);
  return suggestVendor(receipt.seller_vat_id, vendors, taxNumberVendors);
}

const digitsOf = (value: string | null | undefined): string =>
  (value ?? '').replace(/\D/g, '');

/** Vendors of posted or paid bills whose e-invoice carries the same tax number. */
async function loadTaxNumberVendors(
  db: VendorReader,
  receipt: Pick<
    SupplierEInvoiceReceipt,
    'id' | 'tenant_id' | 'seller_tax_number'
  >,
): Promise<VendorIdentity[]> {
  const taxNumber = digitsOf(receipt.seller_tax_number);
  if (!taxNumber) return [];
  const bills = await db.purchaseInvoice.findMany({
    where: {
      ...ACTIVE_BILL_WHERE,
      tenant_id: receipt.tenant_id,
      status: {
        in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
      },
      supplier_e_invoice_receipt: {
        seller_tax_number: { not: null },
        id: { not: receipt.id },
      },
    },
    select: {
      vendor: { select: IDENTITY_SELECT },
      supplier_e_invoice_receipt: { select: { seller_tax_number: true } },
    },
    orderBy: { id: 'asc' },
  });
  return bills
    .filter(
      (bill) =>
        digitsOf(bill.supplier_e_invoice_receipt?.seller_tax_number) ===
        taxNumber,
    )
    .map((bill) => bill.vendor);
}
