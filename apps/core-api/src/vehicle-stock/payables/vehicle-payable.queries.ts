import { ConflictException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { NOT_REVERSED_WHERE } from '../../purchase/purchase-invoice-payment.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { billKey } from './vehicle-payable.helpers.js';

export const PAYABLE_INCLUDE = {
  vendor: { select: { name: true, payment_term_days: true } },
  customer: {
    select: {
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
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
  supplier_bill: true,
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

export const POSTED_BILL_WHERE = {
  status: { in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID] },
  ...NOT_REVERSED_WHERE,
} satisfies Prisma.PurchaseInvoiceWhereInput;

/** AUT-4881: a line of a posted supplier bill names this purchase. */
export async function isOnPostedBill(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  purchaseId: string,
): Promise<boolean> {
  const lines = await db.purchaseInvoiceLine.count({
    where: {
      tenant_id: tenantId,
      vehicle_purchase_id: purchaseId,
      purchase_invoice: POSTED_BILL_WHERE,
    },
  });
  return lines > 0;
}

type BillablePurchase = {
  id: string;
  vendor_id: string | null;
  seller_invoice_number: string | null;
};

const linkKey = (purchaseId: string) => `purchase:${purchaseId}`;

/**
 * Keys of the seller invoices that are already supplier bills, by number or by a linked line (AUT-4881), so
 * the same amount is never owed or exported twice.
 */
export async function loadBilledSellerInvoiceKeys(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  purchases: readonly BillablePurchase[],
): Promise<Set<string>> {
  // Only a supplier's car can be on a supplier bill.
  const linkable = purchases.filter((purchase) => purchase.vendor_id);
  if (linkable.length === 0) return new Set();
  const links = await db.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_purchase_id: { in: linkable.map((purchase) => purchase.id) },
      purchase_invoice: POSTED_BILL_WHERE,
    },
    select: { vehicle_purchase_id: true },
  });
  const linked = links.flatMap(({ vehicle_purchase_id: id }) =>
    id ? [linkKey(id)] : [],
  );
  const vendorIds = [
    ...new Set(
      purchases.flatMap((purchase) =>
        purchase.vendor_id && purchase.seller_invoice_number
          ? [purchase.vendor_id]
          : [],
      ),
    ),
  ];
  if (vendorIds.length === 0) return new Set(linked);
  const bills = await db.purchaseInvoice.findMany({
    where: {
      tenant_id: tenantId,
      vendor_id: { in: vendorIds },
      ...POSTED_BILL_WHERE,
    },
    select: { vendor_id: true, vendor_invoice_number: true },
  });
  return new Set([
    ...linked,
    ...bills.map((bill) => billKey(bill.vendor_id, bill.vendor_invoice_number)),
  ]);
}

export function isBookedAsBill(
  keys: ReadonlySet<string>,
  purchase: BillablePurchase,
): boolean {
  if (keys.has(linkKey(purchase.id))) return true;
  return Boolean(
    purchase.vendor_id &&
    purchase.seller_invoice_number &&
    keys.has(billKey(purchase.vendor_id, purchase.seller_invoice_number)),
  );
}

/** Touch-lock: parallel writes on one purchase serialize here, so an open amount cannot be paid twice. */
export async function lockPurchaseRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  found: { id: string; site_id: string | null },
  now: Date,
): Promise<void> {
  await lockSitesAndAssertActive(
    tx,
    tenantId,
    [found.site_id!],
    'FOR NO KEY UPDATE',
  );
  const locked = await tx.vehiclePurchase.updateMany({
    where: { id: found.id, tenant_id: tenantId },
    data: { updatedAt: now },
  });
  if (locked.count !== 1) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_CHANGED',
      message: 'Vehicle purchase changed; please retry',
    });
  }
}
