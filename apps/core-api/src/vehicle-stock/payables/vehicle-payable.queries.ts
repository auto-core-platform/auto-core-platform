import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { NOT_REVERSED_WHERE } from '../../purchase/purchase-invoice-payment.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { billKey } from './vehicle-payable.helpers.js';

export const PAYABLE_INCLUDE = {
  vendor: { select: { name: true, payment_term_days: true } },
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  trade_in_sales: { select: { sale_number: true, status: true } },
  loan: {
    select: {
      amount: true,
      bank: true,
      contract_number: true,
      papers_received_on: true,
      valid_until: true,
    },
  },
  payments: {
    orderBy: [{ paid_at: 'asc' }, { createdAt: 'asc' }],
    include: {
      invoice_payment: {
        select: { invoice: { select: { invoice_number: true } } },
      },
    },
  },
} satisfies Prisma.VehiclePurchaseInclude;

export type PayablePurchase = Prisma.VehiclePurchaseGetPayload<{
  include: typeof PAYABLE_INCLUDE;
}> & { payable_due_date: Date };

/** Purchases that carry a payable, limited to the caller's sites. */
export async function loadPayablePurchases(
  db: Prisma.TransactionClient | PrismaService,
  where: { tenantId: string; siteIds: string[]; id?: string },
): Promise<PayablePurchase[]> {
  const rows = await db.vehiclePurchase.findMany({
    where: {
      tenant_id: where.tenantId,
      site_id: { in: where.siteIds },
      payable_due_date: { not: null },
      ...(where.id ? { id: where.id } : {}),
    },
    include: PAYABLE_INCLUDE,
    orderBy: [{ payable_due_date: 'asc' }, { id: 'asc' }],
  });
  return rows as PayablePurchase[];
}

/**
 * Keys of the seller invoices that are already supplier bills, so the same amount is never owed or
 * exported twice.
 */
export async function loadBilledSellerInvoiceKeys(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  purchases: readonly {
    vendor_id: string | null;
    seller_invoice_number: string | null;
  }[],
): Promise<Set<string>> {
  const vendorIds = [
    ...new Set(
      purchases.flatMap((purchase) =>
        purchase.vendor_id && purchase.seller_invoice_number
          ? [purchase.vendor_id]
          : [],
      ),
    ),
  ];
  if (vendorIds.length === 0) return new Set();
  const bills = await db.purchaseInvoice.findMany({
    where: {
      tenant_id: tenantId,
      vendor_id: { in: vendorIds },
      status: {
        in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
      },
      ...NOT_REVERSED_WHERE,
    },
    select: { vendor_id: true, vendor_invoice_number: true },
  });
  return new Set(
    bills.map((bill) => billKey(bill.vendor_id, bill.vendor_invoice_number)),
  );
}

export function isBookedAsBill(
  keys: ReadonlySet<string>,
  purchase: {
    vendor_id: string | null;
    seller_invoice_number: string | null;
  },
): boolean {
  return Boolean(
    purchase.vendor_id &&
    purchase.seller_invoice_number &&
    keys.has(billKey(purchase.vendor_id, purchase.seller_invoice_number)),
  );
}
