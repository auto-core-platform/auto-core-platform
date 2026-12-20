import {
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
  WarrantyClaimStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
} from '../finance/receivables/invoice-balance.js';

export const CUSTOMER_ERASURE_BLOCKED_CODE = 'CUSTOMER_ERASURE_BLOCKED';

export type ErasureBlockerCategory =
  | 'OPEN_INVOICE'
  | 'OPEN_LEGACY_ITEM'
  | 'OPEN_CREDIT'
  | 'OPEN_WORKSHOP_ORDER'
  | 'OPEN_SALES_ORDER'
  | 'OPEN_WARRANTY_CLAIM';

export interface ErasureBlockerItem {
  category: ErasureBlockerCategory;
  id: string;
  reference: string;
  amount: string | null;
  currency: string | null;
}

export interface ErasureBlockerSummary {
  blocked: boolean;
  totalCount: number;
  totalAmount: string;
  currency: string;
  items: ErasureBlockerItem[];
  countsByCategory: Partial<Record<ErasureBlockerCategory, number>>;
}

export type ErasureBlockerPrismaClient = Pick<
  Prisma.TransactionClient,
  | 'invoice'
  | 'legacyDocument'
  | 'vehicle'
  | 'workshopOrder'
  | 'salesOrder'
  | 'warrantyClaim'
>;

export type ErasureBlockerCheck = (
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
) => Promise<ErasureBlockerItem[]>;

const FINANCIAL_CATEGORIES = new Set<ErasureBlockerCategory>([
  'OPEN_INVOICE',
  'OPEN_LEGACY_ITEM',
  'OPEN_CREDIT',
]);

async function checkInvoiceAndCreditBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const invoices = await client.invoice.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
    },
    select: {
      id: true,
      invoice_number: true,
      draft_number: true,
      currency: true,
      total_gross: true,
      credit_notes: {
        select: { status: true, total_gross: true },
      },
      payments: {
        select: { id: true, status: true, amount: true },
      },
    },
  });

  const items: ErasureBlockerItem[] = [];
  for (const inv of invoices) {
    const balance = computeInvoiceBalance({
      total_gross: inv.total_gross,
      credit_notes: inv.credit_notes,
      payments: inv.payments,
    });
    const reference = inv.invoice_number ?? inv.draft_number ?? inv.id;
    if (balance.outstanding.gt(0)) {
      items.push({
        category: 'OPEN_INVOICE',
        id: inv.id,
        reference,
        amount: balance.outstanding.toFixed(2),
        currency: inv.currency,
      });
    } else {
      const credit = computeInvoiceCredit(balance);
      if (credit.gt(0)) {
        items.push({
          category: 'OPEN_CREDIT',
          id: inv.id,
          reference,
          amount: credit.toFixed(2),
          currency: inv.currency,
        });
      }
    }
  }
  return items;
}

async function checkLegacyOpenItemBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const docs = await client.legacyDocument.findMany({
    where: {
      tenant_id: tenantId,
      OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      remaining_amount: { gt: new Prisma.Decimal(0) },
    },
    select: {
      id: true,
      doc_no: true,
      remaining_amount: true,
      currency: true,
    },
  });

  return docs.map((doc) => ({
    category: 'OPEN_LEGACY_ITEM',
    id: doc.id,
    reference: doc.doc_no,
    amount: new Prisma.Decimal(doc.remaining_amount ?? 0)
      .toDecimalPlaces(2)
      .toFixed(2),
    currency: doc.currency ?? 'EUR',
  }));
}

async function checkVehicleDepositBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const vehicles = await client.vehicle.findMany({
    where: {
      tenant_id: tenantId,
      reserved_for_customer_id: customerId,
      reservation_deposit: { gt: new Prisma.Decimal(0) },
    },
    select: {
      id: true,
      plate: true,
      vin: true,
      reservation_deposit: true,
    },
  });

  return vehicles.map((vehicle) => ({
    category: 'OPEN_CREDIT',
    id: vehicle.id,
    reference: vehicle.plate ?? vehicle.vin ?? vehicle.id,
    amount: new Prisma.Decimal(vehicle.reservation_deposit ?? 0)
      .toDecimalPlaces(2)
      .toFixed(2),
    currency: 'EUR',
  }));
}

async function checkWorkshopOrderBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const orders = await client.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      status: {
        notIn: [
          WorkshopOrderStatus.COMPLETED,
          WorkshopOrderStatus.INVOICED,
          WorkshopOrderStatus.CANCELLED,
        ],
      },
    },
    select: {
      id: true,
      order_number: true,
    },
  });

  return orders.map((order) => ({
    category: 'OPEN_WORKSHOP_ORDER',
    id: order.id,
    reference: order.order_number,
    amount: null,
    currency: null,
  }));
}

async function checkSalesOrderBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const orders = await client.salesOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: {
        notIn: [SalesOrderStatus.COMPLETED, SalesOrderStatus.INVOICED],
      },
    },
    select: {
      id: true,
      order_number: true,
    },
  });

  return orders.map((order) => ({
    category: 'OPEN_SALES_ORDER',
    id: order.id,
    reference: order.order_number,
    amount: null,
    currency: null,
  }));
}

async function checkWarrantyClaimBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const claims = await client.warrantyClaim.findMany({
    where: {
      tenant_id: tenantId,
      status: { not: WarrantyClaimStatus.CLOSED },
      workshop_order: {
        tenant_id: tenantId,
        OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      },
    },
    select: {
      id: true,
      claim_number: true,
    },
  });

  return claims.map((claim) => ({
    category: 'OPEN_WARRANTY_CLAIM',
    id: claim.id,
    reference: claim.claim_number ?? claim.id,
    amount: null,
    currency: null,
  }));
}

/**
 * Shared GDPR erasure blocker registry (AUT-2819).
 * Follow-up tickets (AUT-3987 loaner bookings, AUT-4169 tyre storage) append their checks here.
 */
export const ERASURE_BLOCKER_CHECKS: readonly ErasureBlockerCheck[] = [
  checkInvoiceAndCreditBlockers,
  checkLegacyOpenItemBlockers,
  checkVehicleDepositBlockers,
  checkWorkshopOrderBlockers,
  checkSalesOrderBlockers,
  checkWarrantyClaimBlockers,
];

export async function collectCustomerErasureBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
  checks: readonly ErasureBlockerCheck[] = ERASURE_BLOCKER_CHECKS,
): Promise<ErasureBlockerSummary> {
  const results = await Promise.all(
    checks.map((check) => check(client, tenantId, customerId)),
  );
  const items = results.flat();

  const countsByCategory: Partial<Record<ErasureBlockerCategory, number>> = {};
  let totalAmount = new Prisma.Decimal(0);

  for (const item of items) {
    countsByCategory[item.category] =
      (countsByCategory[item.category] ?? 0) + 1;
    if (FINANCIAL_CATEGORIES.has(item.category) && item.amount !== null) {
      totalAmount = totalAmount.plus(new Prisma.Decimal(item.amount));
    }
  }

  return {
    blocked: items.length > 0,
    totalCount: items.length,
    totalAmount: totalAmount.toDecimalPlaces(2).toFixed(2),
    currency: 'EUR',
    items,
    countsByCategory,
  };
}
