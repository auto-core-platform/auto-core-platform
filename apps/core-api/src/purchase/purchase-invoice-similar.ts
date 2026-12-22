import { type Prisma, PurchaseInvoiceStatus } from '@prisma/client';

import { normalizeVendorInvoiceNumber } from './purchase-invoice.helpers.js';

/** Spaces are already gone after normalizing; then every dash, soft hyphen, minus, slash and dot. */
const SEPARATORS = /[\p{Pd}\u00ad\u2212/\\\u2044\u2215\uff0f.\uff0e]/gu;

/** Newest bills of one vendor compared by number; far above what one vendor sends in years. */
const COMPARED_BILLS_LIMIT = 5000;

const SELECT = {
  id: true,
  vendor_invoice_number: true,
  invoice_date: true,
  total_amount: true,
} satisfies Prisma.PurchaseInvoiceSelect;

/** The bill number without any separator: only for the hint, never for blocking (AUT-3253). */
export function compactVendorInvoiceNumber(value: string): string {
  return normalizeVendorInvoiceNumber(value).replace(SEPARATORS, '');
}

/** Bill date and gross amount as one more sign of the same paper bill; null when either is unusable. */
function sameDayAndAmount(
  invoiceDate?: string,
  amount?: string,
): Prisma.PurchaseInvoiceWhereInput | null {
  const day = new Date(`${invoiceDate?.slice(0, 10)}T00:00:00.000Z`);
  const gross = Number(amount);
  if (Number.isNaN(day.getTime()) || !Number.isFinite(gross) || gross <= 0)
    return null;
  return {
    invoice_date: { gte: day, lt: new Date(day.getTime() + 86_400_000) },
    OR: [{ total_amount: gross }, { document_total: gross }],
  };
}

/**
 * AUT-3253: a bill of this vendor that looks like the one being entered (number differs only in
 * separators, or same date and amount). Tenant-scoped, ignores cancelled bills and the edited one.
 */
export async function findSimilarVendorInvoice(
  client: Pick<Prisma.TransactionClient, 'purchaseInvoice'>,
  tenantId: string,
  input: {
    vendorId: string;
    vendorInvoiceNumber: string;
    excludeId?: string;
    invoiceDate?: string;
    amount?: string;
  },
) {
  const where: Prisma.PurchaseInvoiceWhereInput = {
    tenant_id: tenantId,
    vendor_id: input.vendorId,
    status: { not: PurchaseInvoiceStatus.CANCELLED },
    ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
  };
  const wanted = compactVendorInvoiceNumber(input.vendorInvoiceNumber);
  const numbered = wanted
    ? await client.purchaseInvoice.findMany({
        where,
        select: SELECT,
        orderBy: { createdAt: 'desc' },
        take: COMPARED_BILLS_LIMIT,
      })
    : [];
  const twin = sameDayAndAmount(input.invoiceDate, input.amount);
  const match =
    numbered.find(
      (bill) =>
        compactVendorInvoiceNumber(bill.vendor_invoice_number) === wanted,
    ) ??
    (twin
      ? await client.purchaseInvoice.findFirst({
          where: { ...where, AND: [twin] },
          select: SELECT,
          orderBy: { createdAt: 'desc' },
        })
      : null);
  return match
    ? {
        id: match.id,
        vendorInvoiceNumber: match.vendor_invoice_number,
        invoiceDate: match.invoice_date.toISOString(),
        totalAmount: Number(match.total_amount),
      }
    : null;
}
