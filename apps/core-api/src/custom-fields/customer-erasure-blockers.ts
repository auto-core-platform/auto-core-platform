import { ConflictException } from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  LegacyDocumentType,
  MigrationRunStatus,
  Prisma,
  SalesOrderStatus,
  VehicleSaleStatus,
  WarrantyClaimStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
} from '../finance/receivables/invoice-balance.js';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';
import {
  assertNoLoanerOut,
  findLoanersOut,
} from '../loaner-vehicles/loaner-erasure.helpers.js';
import {
  findStoredTyreSets,
  storedTyreSetsException,
  type StoredTyreSetRef,
} from './customer-erasure-tyre-sets.js';

export const CUSTOMER_ERASURE_BLOCKED_CODE = 'CUSTOMER_ERASURE_BLOCKED';

export type ErasureBlockerCategory =
  | 'OPEN_INVOICE'
  | 'OPEN_LEGACY_ITEM'
  | 'OPEN_CREDIT'
  | 'OPEN_WORKSHOP_ORDER'
  | 'OPEN_SALES_ORDER'
  | 'OPEN_WARRANTY_CLAIM'
  | 'STORED_TYRE_SET'
  | 'LOANER_OUT';

export interface ErasureBlockerItem {
  category: ErasureBlockerCategory;
  id: string;
  reference: string;
  amount: string | null;
  currency: string | null;
  /** Only for `STORED_TYRE_SET`: where the set is, so the user can open it. */
  tyreSet?: StoredTyreSetRef;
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
  | 'vehicleSale'
  | 'warrantyClaim'
  | 'tyreSet'
  | 'loanerBooking'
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
      status: { not: InvoiceStatus.CANCELLED },
    },
    select: {
      id: true,
      invoice_number: true,
      draft_number: true,
      currency: true,
      status: true,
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
    // A draft is work that still has to be invoiced; it has no receivable amount yet.
    if (inv.status === InvoiceStatus.DRAFT) {
      items.push({
        category: 'OPEN_INVOICE',
        id: inv.id,
        reference: inv.draft_number,
        amount: null,
        currency: null,
      });
      continue;
    }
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
  // Same snapshot as the legacy open item list: superseded or unapplied import runs never block.
  const docs = await client.legacyDocument.findMany({
    where: {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      superseded_by_run_id: null,
      migration_run: { status: MigrationRunStatus.APPLIED },
      OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      remaining_amount: { not: new Prisma.Decimal(0) },
    },
    select: {
      id: true,
      doc_no: true,
      remaining_amount: true,
      currency: true,
    },
  });

  return docs.map((doc): ErasureBlockerItem => {
    const remaining = new Prisma.Decimal(doc.remaining_amount ?? 0);
    return {
      // A negative balance is money the business owes the customer.
      category: remaining.isNegative() ? 'OPEN_CREDIT' : 'OPEN_LEGACY_ITEM',
      id: doc.id,
      reference: doc.doc_no,
      amount: remaining.abs().toFixed(2),
      currency: doc.currency,
    };
  });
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
      AND: [
        {
          OR: [
            { customer_id: customerId },
            { bill_to_customer_id: customerId },
          ],
        },
        {
          OR: [
            {
              status: {
                in: [
                  WorkshopOrderStatus.SCHEDULED,
                  WorkshopOrderStatus.INTAKE,
                  WorkshopOrderStatus.IN_PROGRESS,
                ],
              },
            },
            // Completed customer work that is not INVOICED yet; its lines are judged below.
            {
              status: WorkshopOrderStatus.COMPLETED,
              purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
            },
          ],
        },
      ],
    },
    select: {
      id: true,
      order_number: true,
      status: true,
      invoices: { select: { status: true, cost_bearer: true } },
      tasks: {
        select: {
          cost_bearer: true,
          line_items: {
            select: {
              cost_bearer: true,
              unit_price: true,
              part_execution_status: true,
            },
          },
        },
      },
    },
  });

  const open = orders.filter((order) => {
    if (order.status !== WorkshopOrderStatus.COMPLETED) return true;
    // A bearer with a non-draft invoice is never invoiced again (createSplitDraftInvoices), and a
    // discarded sibling draft can leave the order COMPLETED. Another bearer's draft covers nothing.
    const invoiced = new Set(
      order.invoices
        .filter((invoice) => invoice.status !== InvoiceStatus.DRAFT)
        .map((invoice) => invoice.cost_bearer),
    );
    return order.tasks.some((task) =>
      task.line_items.some((line) => {
        const bearer = effectiveLineCostBearer(task, line);
        return (
          line.unit_price.gt(0) &&
          line.part_execution_status !==
            WorkshopPartLineExecutionStatus.CANCELLED &&
          // Internal lines are never invoiced, so they must not block for good.
          bearer !== CostBearer.INTERNAL &&
          !invoiced.has(bearer)
        );
      }),
    );
  });

  return open.map((order) => ({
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
      OR: [
        {
          status: {
            in: [
              SalesOrderStatus.DRAFT,
              SalesOrderStatus.CONFIRMED,
              SalesOrderStatus.IN_PROGRESS,
            ],
          },
        },
        // Completed but never invoiced.
        {
          status: SalesOrderStatus.COMPLETED,
          invoice: null,
          total_amount: { gt: new Prisma.Decimal(0) },
        },
      ],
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

async function checkVehicleSaleBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  // A concluded sales contract that is not invoiced yet.
  const sales = await client.vehicleSale.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: VehicleSaleStatus.DRAFT,
      contract_concluded_at: { not: null },
    },
    select: {
      id: true,
      sale_number: true,
    },
  });

  return sales.map((sale) => ({
    category: 'OPEN_SALES_ORDER',
    id: sale.id,
    reference: sale.sale_number,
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
      workshop_order: { select: { order_number: true } },
    },
  });

  // A claim has no number of its own; it is named after its workshop order.
  return claims.map((claim) => ({
    category: 'OPEN_WARRANTY_CLAIM',
    id: claim.id,
    reference: claim.workshop_order.order_number,
    amount: null,
    currency: null,
  }));
}

async function checkStoredTyreSetBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const sets = await findStoredTyreSets(client, tenantId, customerId);
  return sets.map((tyreSet) => ({
    category: 'STORED_TYRE_SET',
    id: tyreSet.id,
    reference: tyreSet.number,
    amount: null,
    currency: null,
    tyreSet,
  }));
}

async function checkLoanerOutBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const loaners = await findLoanersOut(client, tenantId, customerId);
  return loaners.map((loaner) => ({
    category: 'LOANER_OUT',
    id: loaner.id,
    reference: loaner.label,
    amount: null,
    currency: null,
  }));
}

/**
 * Shared GDPR erasure blocker registry (AUT-2819), with the stored tyre sets (AUT-4169) and loaners out (AUT-3987).
 * Everything that refuses an erasure for good belongs here, so the status and the refusal name the same items.
 */
export const ERASURE_BLOCKER_CHECKS: readonly ErasureBlockerCheck[] = [
  checkInvoiceAndCreditBlockers,
  checkLegacyOpenItemBlockers,
  checkVehicleDepositBlockers,
  checkWorkshopOrderBlockers,
  checkSalesOrderBlockers,
  checkVehicleSaleBlockers,
  checkWarrantyClaimBlockers,
  checkStoredTyreSetBlockers,
  checkLoanerOutBlockers,
];

export async function collectCustomerErasureBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
  checks: readonly ErasureBlockerCheck[] = ERASURE_BLOCKER_CHECKS,
): Promise<ErasureBlockerSummary> {
  // One after the other: inside the erase transaction all checks share one connection.
  const items: ErasureBlockerItem[] = [];
  for (const check of checks) {
    items.push(...(await check(client, tenantId, customerId)));
  }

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

export function emptyErasureBlockerSummary(): ErasureBlockerSummary {
  return {
    blocked: false,
    totalCount: 0,
    totalAmount: '0.00',
    currency: 'EUR',
    items: [],
    countsByCategory: {},
  };
}

/**
 * Refuses the erasure while anything is open. When only tyre sets or only a loaner are left, the refusal keeps its own
 * code, which names them; everything else, also a mix, answers `CUSTOMER_ERASURE_BLOCKED` with the count of all items.
 */
export async function assertNoCustomerErasureBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  const summary = await collectCustomerErasureBlockers(
    client,
    tenantId,
    customerId,
  );
  if (!summary.blocked) return;

  const tyreSets = summary.items.flatMap((item) => item.tyreSet ?? []);
  if (tyreSets.length === summary.totalCount) {
    throw storedTyreSetsException(tyreSets);
  }
  if (summary.countsByCategory.LOANER_OUT === summary.totalCount) {
    await assertNoLoanerOut(client, tenantId, customerId);
  }
  throw new ConflictException({
    code: CUSTOMER_ERASURE_BLOCKED_CODE,
    message:
      'Customer cannot be erased while receivables, credits, orders, warranty claims, stored tyre sets or loaners are open.',
    count: summary.totalCount,
    totalAmount: summary.totalAmount,
    currency: summary.currency,
    blockers: summary.items,
    countsByCategory: summary.countsByCategory,
  });
}
