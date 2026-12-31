import { ConflictException } from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
  VehicleSaleStatus,
  WarrantyClaimStatus,
  WorkshopOrderPurpose,
  VehicleDepositStatus,
  VehicleOrderStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { isSplitInvoicingEnabled } from '../invoices/invoice-split-creation.helpers.js';
import { currentSnapshotWhere } from '../legacy-document/legacy-open-item-search-where.js';
import {
  assertNoLoanerOut,
  findLoanersOut,
  findOpenLoanerFees,
} from '../loaner-vehicles/loaner-erasure.helpers.js';
import {
  hasUnbilledLine,
  UNBILLED_LINE_SELECT,
} from '../workshop/workshop-billed-lines.js';
import { BILLING_INVOICE_STATUS } from '../workshop/workshop-billed-line.guard.js';
import { billedInvoiceSelect } from '../workshop/workshop-order-rebilling.helpers.js';
import {
  findStoredTyreSets,
  storedTyreSetsException,
  type ErasureBlockerPage,
} from './customer-erasure-tyre-sets.js';

export const CUSTOMER_ERASURE_BLOCKED_CODE = 'CUSTOMER_ERASURE_BLOCKED';

export type ErasureBlockerCategory =
  | 'OPEN_INVOICE'
  | 'OPEN_LEGACY_ITEM'
  | 'OPEN_CREDIT'
  | 'OPEN_WORKSHOP_ORDER'
  | 'OPEN_SALES_ORDER'
  | 'OPEN_VEHICLE_ORDER'
  | 'OPEN_WARRANTY_CLAIM'
  | 'STORED_TYRE_SET'
  | 'LOANER_OUT'
  | 'OPEN_LOANER_FEE';

export interface ErasureBlockerItem {
  category: ErasureBlockerCategory;
  id: string;
  reference: string;
  amount: string | null;
  currency: string | null;
  /** Set on an item from the previous system: only its import or closing clears it. */
  legacy?: true;
  /** Set on completed work whose invoices are all credited in full: it is billed again or its prices go to 0. */
  credited?: true;
  /** Only for `STORED_TYRE_SET`: where the set is, so the user can open it. */
  tyreSet?: ErasureBlockerPage;
  /** Only for `OPEN_LOANER_FEE`: the page that invoices or waives the cost. */
  loanerFee?: ErasureBlockerPage;
}

export interface ErasureBlockerSummary {
  blocked: boolean;
  totalCount: number;
  /** What the customer owes, in `currency`. Items in another currency are only in the list. */
  totalAmount: string;
  /** What the business owes the customer, in `currency`. */
  totalCredit: string;
  currency: string;
  items: ErasureBlockerItem[];
  countsByCategory: Partial<Record<ErasureBlockerCategory, number>>;
}

export type ErasureBlockerPrismaClient = Pick<
  Prisma.TransactionClient,
  | 'invoice'
  | 'legacyDocument'
  | 'vehicle'
  | 'vehicleDeposit'
  | 'customerAdvance'
  | 'workshopOrder'
  | 'salesOrder'
  | 'vehicleSale'
  | 'vehicleOrder'
  | 'warrantyClaim'
  | 'tyreSet'
  | 'loanerBooking'
  | 'financeSettings'
>;

export type ErasureBlockerCheck = (
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
) => Promise<ErasureBlockerItem[]>;

const TOTAL_CURRENCY = 'EUR';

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
      ...invoiceBalanceSelect(tenantId),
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
    const balance = computeInvoiceBalance(inv);
    const reference = inv.invoice_number ?? inv.draft_number ?? inv.id;
    if (balance.outstanding.gt(0)) {
      items.push({
        category: 'OPEN_INVOICE',
        id: inv.id,
        reference,
        amount: balance.outstanding.toFixed(2),
        currency: inv.currency ?? TOTAL_CURRENCY,
      });
    } else {
      const credit = computeInvoiceCredit(balance);
      if (credit.gt(0)) {
        items.push({
          category: 'OPEN_CREDIT',
          id: inv.id,
          reference,
          amount: credit.toFixed(2),
          currency: inv.currency ?? TOTAL_CURRENCY,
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
      ...currentSnapshotWhere(tenantId),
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
      legacy: true,
    };
  });
}

/** AUT-2925: credit without an invoice is still owed to the customer. */
async function checkCustomerAdvanceBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const open = await client.customerAdvance.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      reversed_at: null,
      remaining_amount: { gt: new Prisma.Decimal(0) },
    },
    select: { id: true, remaining_amount: true },
  });
  return open.map((advance) => ({
    category: 'OPEN_CREDIT',
    id: advance.id,
    reference: advance.id,
    amount: advance.remaining_amount.toFixed(2),
    currency: TOTAL_CURRENCY,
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

  // AUT-4444: a deposit kept as customer credit is still owed to the customer.
  const kept = await client.vehicleDeposit.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: VehicleDepositStatus.CUSTOMER_CREDIT,
    },
    select: { id: true, amount: true },
  });
  const keptCredits: ErasureBlockerItem[] = kept.map((deposit) => ({
    category: 'OPEN_CREDIT',
    id: deposit.id,
    reference: deposit.id,
    amount: deposit.amount.toFixed(2),
    currency: 'EUR',
  }));

  const reserved: ErasureBlockerItem[] = vehicles.map((vehicle) => ({
    category: 'OPEN_CREDIT',
    id: vehicle.id,
    reference: vehicle.plate ?? vehicle.vin ?? vehicle.id,
    amount: new Prisma.Decimal(vehicle.reservation_deposit ?? 0)
      .toDecimalPlaces(2)
      .toFixed(2),
    currency: 'EUR',
  }));
  return [...reserved, ...keptCredits];
}

/** Every issued invoice of the completed order is credited in full, so nothing of it counts as billed. */
function isFullyCredited(order: {
  status: WorkshopOrderStatus;
  invoices: { status: InvoiceStatus; fully_credited_at: Date | null }[];
}): boolean {
  if (order.status !== WorkshopOrderStatus.COMPLETED) return false;
  const notBilling: InvoiceStatus[] = BILLING_INVOICE_STATUS.notIn;
  const issued = order.invoices.filter(
    ({ status }) => !notBilling.includes(status),
  );
  return issued.length > 0 && issued.every((inv) => inv.fully_credited_at);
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
      billing_round: true,
      invoices: { select: billedInvoiceSelect(tenantId) },
      tasks: {
        select: {
          cost_bearer: true,
          line_items: { select: UNBILLED_LINE_SELECT },
        },
      },
    },
  });

  // The setting only matters for judging completed work.
  const splitInvoicing =
    orders.some((order) => order.status === WorkshopOrderStatus.COMPLETED) &&
    (await isSplitInvoicingEnabled(client, tenantId));
  const open = orders.filter(
    (order) =>
      order.status !== WorkshopOrderStatus.COMPLETED ||
      hasUnbilledLine(
        {
          ...order,
          // A line without a price leaves nothing to bill, so it must not block.
          tasks: order.tasks.map((task) => ({
            ...task,
            line_items: task.line_items.filter((line) => line.unit_price.gt(0)),
          })),
        },
        splitInvoicing,
      ),
  );

  return open.map((order) => ({
    category: 'OPEN_WORKSHOP_ORDER',
    id: order.id,
    reference: order.order_number,
    amount: null,
    currency: null,
    ...(isFullyCredited(order) && { credited: true }),
  }));
}

/** Sales orders that are still open, or completed but never invoiced. */
const openSalesOrderWhere = (
  tenantId: string,
  customerId: string,
): Prisma.SalesOrderWhereInput => ({
  tenant_id: tenantId,
  AND: [
    {
      OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
    },
  ],
  // AUT-3333: the hidden order of a free invoice; its draft invoice blocks by itself.
  invoice_only: false,
  OR: [
    {
      status: {
        in: [
          SalesOrderStatus.DRAFT,
          SalesOrderStatus.CONFIRMED,
          SalesOrderStatus.IN_PROGRESS,
          // Handed over, still to be invoiced (AUT-4530).
          SalesOrderStatus.DELIVERED,
        ],
      },
    },
    {
      status: SalesOrderStatus.COMPLETED,
      invoice: null,
      total_amount: { gt: new Prisma.Decimal(0) },
    },
  ],
});

async function checkSalesOrderBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const orders = await client.salesOrder.findMany({
    where: openSalesOrderWhere(tenantId, customerId),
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
      OR: [
        { customer_id: customerId },
        { financing: { is: { driver_customer_id: customerId } } },
      ],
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

/** AUT-4548: an order of the customer that is neither received nor cancelled. */
async function checkVehicleOrderBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const orders = await client.vehicleOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: {
        notIn: [VehicleOrderStatus.RECEIVED, VehicleOrderStatus.CANCELLED],
      },
    },
    select: { id: true, order_number: true },
  });

  return orders.map((order) => ({
    category: 'OPEN_VEHICLE_ORDER',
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

async function checkOpenLoanerFeeBlockers(
  client: ErasureBlockerPrismaClient,
  tenantId: string,
  customerId: string,
): Promise<ErasureBlockerItem[]> {
  const fees = await findOpenLoanerFees(
    client,
    tenantId,
    customerId,
    openSalesOrderWhere(tenantId, customerId),
  );
  // Like a draft invoice it has no receivable amount yet; warranty or goodwill may bear it.
  return fees.map((loanerFee) => ({
    category: 'OPEN_LOANER_FEE',
    id: loanerFee.id,
    reference: loanerFee.number,
    amount: null,
    currency: null,
    loanerFee,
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
  checkCustomerAdvanceBlockers,
  checkWorkshopOrderBlockers,
  checkSalesOrderBlockers,
  checkVehicleSaleBlockers,
  checkVehicleOrderBlockers,
  checkWarrantyClaimBlockers,
  checkStoredTyreSetBlockers,
  checkLoanerOutBlockers,
  checkOpenLoanerFeeBlockers,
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
  let totalCredit = new Prisma.Decimal(0);

  for (const item of items) {
    countsByCategory[item.category] =
      (countsByCategory[item.category] ?? 0) + 1;
    if (item.amount === null || item.currency !== TOTAL_CURRENCY) continue;
    if (item.category === 'OPEN_CREDIT') {
      totalCredit = totalCredit.plus(item.amount);
    } else {
      totalAmount = totalAmount.plus(item.amount);
    }
  }

  return {
    blocked: items.length > 0,
    totalCount: items.length,
    totalAmount: totalAmount.toFixed(2),
    totalCredit: totalCredit.toFixed(2),
    currency: TOTAL_CURRENCY,
    items,
    countsByCategory,
  };
}

export function emptyErasureBlockerSummary(): ErasureBlockerSummary {
  return {
    blocked: false,
    totalCount: 0,
    totalAmount: '0.00',
    totalCredit: '0.00',
    currency: TOTAL_CURRENCY,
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
      'Customer cannot be erased while receivables, credits, orders, warranty claims, stored tyre sets, loaners or loaner costs are open.',
    count: summary.totalCount,
    totalAmount: summary.totalAmount,
    totalCredit: summary.totalCredit,
    currency: summary.currency,
    blockers: summary.items,
    countsByCategory: summary.countsByCategory,
  });
}
