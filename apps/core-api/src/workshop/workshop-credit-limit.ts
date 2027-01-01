import { ConflictException } from '@nestjs/common';
import {
  AuditLogAction,
  CostBearer,
  InvoiceStatus,
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import type { AuditService } from '../audit/audit.service.js';
import {
  loadCreditUsedAmount,
  workshopCustomerGross,
} from '../customer/credit-limit/credit-used-amount.js';
import { findWorkshopOrderForDraftInvoice } from '../invoices/invoice-creation.helpers.js';
import {
  isSplitInvoicingEnabled,
  previewCostBearerTotals,
} from '../invoices/invoice-split-creation.helpers.js';
import { billedLineFilter } from '../invoices/invoice-billing-rounds.helpers.js';
import { loadLineTaxContext } from '../invoices/line-tax-rate.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';
import { loadShopSuppliesSettings } from '../invoices/shop-supplies.helpers.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';

const CREDIT_LIMIT_EXCEEDED_CODE = 'CUSTOMER_CREDIT_LIMIT_EXCEEDED';
const CREDIT_LIMIT_AUDIT_SOURCE = 'credit_limit_override';
const AUDIT_ENTITY = 'WorkshopOrder';

/** Work in the shop: the order is released and not yet finished. Nothing is asked about finished work. */
export const CREDIT_LIMIT_OPEN_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

export type WorkshopCreditExcess = {
  payerId: string;
  payerName: string;
  limit: string;
  used: string;
  documentAmount: string;
};

type Db = Prisma.TransactionClient;

const ISSUED_INVOICES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.FINALIZED,
  InvoiceStatus.PAID,
];

const ORDER_SELECT = {
  site_id: true,
  purpose: true,
  customer_id: true,
  bill_to_customer_id: true,
  billing_round: true,
  invoices: {
    select: {
      status: true,
      billing_round: true,
      fully_credited_at: true,
      cost_bearer: true,
      items: { select: { workshop_task_line_item_id: true } },
    },
  },
  estimates: {
    select: {
      versions: {
        where: { status: WorkshopEstimateStatus.APPROVED },
        orderBy: { version: 'desc' },
        take: 1,
        select: { total_gross: true, approved_total_gross: true },
      },
    },
  },
  ...ORDER_LINES_SELECT,
} satisfies Prisma.WorkshopOrderSelect;

type CreditOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

function sharesCost(order: CreditOrder): boolean {
  const other = (bearer: CostBearer | null) =>
    !!bearer && bearer !== CostBearer.CUSTOMER;
  return order.tasks.some(
    (task) =>
      other(task.cost_bearer) ||
      task.line_items.some((line) => other(line.cost_bearer)),
  );
}

/** The order's lines that no invoice to the customer counts yet, and whether such an invoice exists (AUT-4049). */
function unbilled(order: CreditOrder) {
  const issued = order.invoices.filter((invoice) =>
    ISSUED_INVOICES.includes(invoice.status),
  );
  const isBilled = billedLineFilter({
    billing_round: order.billing_round,
    invoices: issued,
  });
  return {
    invoiced: issued.some(
      (invoice) =>
        !invoice.fully_credited_at &&
        (invoice.cost_bearer ?? CostBearer.CUSTOMER) === CostBearer.CUSTOMER,
    ),
    tasks: order.tasks.map((task) => ({
      ...task,
      line_items: task.line_items.filter(
        (line) => !isBilled(line.id, CostBearer.CUSTOMER),
      ),
    })),
  };
}

/**
 * The approved estimate, or the lines where more work than approved is on the order. Only the lines count once
 * an invoice exists (the invoiced ones are in the used amount) or another cost bearer takes part of the work.
 */
async function customerAmount(
  db: Db,
  tenantId: string,
  siteId: string,
  order: CreditOrder,
): Promise<Prisma.Decimal> {
  const { invoiced, tasks } = unbilled(order);
  const pricing = await loadEstimatePricing(db, tenantId, siteId);
  const lines = workshopCustomerGross(tasks, pricing);
  const approved = order.estimates[0]?.versions[0];
  const agreed = approved?.approved_total_gross ?? approved?.total_gross;
  return agreed && !invoiced && !sharesCost(order)
    ? Prisma.Decimal.max(agreed, lines)
    : lines;
}

function paysForThirdPartyWork(order: CreditOrder): boolean {
  const thirdParty: Array<CostBearer | null> = [
    CostBearer.WARRANTY,
    CostBearer.GOODWILL,
  ];
  return order.tasks.some(
    (task) =>
      thirdParty.includes(task.cost_bearer) ||
      task.line_items.some((line) => thirdParty.includes(line.cost_bearer)),
  );
}

/** Warranty and goodwill payers each answer for their own part, priced like their invoice draft. */
async function thirdPartyAmounts(
  db: Db,
  tenantId: string,
  siteId: string,
  orderId: string,
  order: CreditOrder,
): Promise<Array<[string, Prisma.Decimal]>> {
  if (!paysForThirdPartyWork(order)) return [];
  if (!(await isSplitInvoicingEnabled(db, tenantId))) return [];
  const draftOrder = await findWorkshopOrderForDraftInvoice(
    db,
    tenantId,
    siteId,
    orderId,
  );
  if (!draftOrder) return [];
  const { groups } = await previewCostBearerTotals(db, {
    order: draftOrder,
    tenantId,
    orderSiteId: siteId,
    shopSupplies: await loadShopSuppliesSettings(db, tenantId, siteId),
    tax: await loadLineTaxContext(db, tenantId, siteId),
  });
  return groups.flatMap((group) =>
    group.costBearer !== CostBearer.CUSTOMER && group.payerCustomerId
      ? [
          [
            group.payerCustomerId,
            new Prisma.Decimal(group.totals.totalGross),
          ] as [string, Prisma.Decimal],
        ]
      : [],
  );
}

/** What each payer of the order is still to be billed for. */
async function amountsByPayer(
  db: Db,
  tenantId: string,
  orderId: string,
  order: CreditOrder & { site_id: string },
): Promise<Map<string, Prisma.Decimal>> {
  const amounts = new Map<string, Prisma.Decimal>();
  const add = (payerId: string, amount: Prisma.Decimal) =>
    amounts.set(payerId, amount.plus(amounts.get(payerId) ?? 0));

  const payerId = orderPayerOf(order).customerId;
  if (payerId) {
    add(payerId, await customerAmount(db, tenantId, order.site_id, order));
  }
  for (const [thirdPartyId, amount] of await thirdPartyAmounts(
    db,
    tenantId,
    order.site_id,
    orderId,
    order,
  )) {
    add(thirdPartyId, amount);
  }
  return amounts;
}

/** The amount last confirmed per payer, read from the audit log of the order. */
async function confirmedAmounts(
  db: Db,
  tenantId: string,
  orderId: string,
): Promise<Map<string, Prisma.Decimal>> {
  const rows = await db.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: AUDIT_ENTITY,
      entity_id: orderId,
      source: CREDIT_LIMIT_AUDIT_SOURCE,
    },
    orderBy: { occurred_at: 'desc' },
    select: { after: true },
  });
  const confirmed = new Map<string, Prisma.Decimal>();
  for (const row of rows) {
    const after = row.after as {
      customer_id?: string;
      documentAmount?: string;
    } | null;
    if (!after?.customer_id || !after.documentAmount) continue;
    if (confirmed.has(after.customer_id)) continue;
    confirmed.set(after.customer_id, new Prisma.Decimal(after.documentAmount));
  }
  return confirmed;
}

/**
 * AUT-4907: the payers the order takes above their credit limit and who have not been confirmed for this amount.
 * Same used amount as on the sales order (AUT-4520), without this order.
 */
export async function loadWorkshopCreditExcess(
  db: Db,
  tenantId: string,
  siteId: string,
  orderId: string,
  /** The payer the running change sets; omitted, the stored one counts. */
  billToCustomerId?: string | null,
): Promise<WorkshopCreditExcess[]> {
  // No limit entered anywhere: nothing changes, and nothing else is read.
  const anyLimit = await db.customer.findFirst({
    where: { tenant_id: tenantId, credit_limit: { not: null } },
    select: { id: true },
  });
  if (!anyLimit) return [];

  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: ORDER_SELECT,
  });
  if (!order) return [];
  if (order.purpose !== WorkshopOrderPurpose.CUSTOMER_REPAIR) return [];

  const amounts = await amountsByPayer(db, tenantId, orderId, {
    ...order,
    ...(billToCustomerId !== undefined
      ? { bill_to_customer_id: billToCustomerId }
      : {}),
    site_id: siteId,
  });
  const payers = await db.customer.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...amounts.keys()] },
      credit_limit: { not: null },
    },
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
      credit_limit: true,
    },
  });
  if (payers.length === 0) return [];
  const confirmed = await confirmedAmounts(db, tenantId, orderId);

  const excess: WorkshopCreditExcess[] = [];
  for (const payer of payers) {
    const limit = payer.credit_limit!;
    const amount = amounts.get(payer.id)!;
    if (amount.lte(0) || amount.lte(confirmed.get(payer.id) ?? 0)) continue;
    const used = await loadCreditUsedAmount(db, {
      tenantId,
      payerId: payer.id,
      excludeWorkshopOrderId: orderId,
    });
    if (used.plus(amount).lte(limit)) continue;
    excess.push({
      payerId: payer.id,
      payerName: formatCustomerName(payer) ?? '',
      limit: limit.toFixed(2),
      used: used.toFixed(2),
      documentAmount: amount.toFixed(2),
    });
  }
  return excess;
}

/**
 * AUT-4907: a warning, not a block. Above a limit the step needs a reason, which is logged per payer with the
 * amount; the same order is asked again only when it grows beyond that amount. Only office steps call this: a
 * mechanic is never stopped, and invoicing is never stopped. Returns what writes the audit rows, so that a caller
 * whose change can still fail records only a release that happened.
 */
export async function checkWorkshopCreditAcknowledged(params: {
  tx: Db;
  tenantId: string;
  siteId: string;
  orderId: string;
  reason?: string;
  /** Who goes on, for the audit row. */
  firebaseUid?: string | null;
  /** Optional only because the intake services declare it so; a confirmation is never left unlogged. */
  auditService?: AuditService;
  billToCustomerId?: string | null;
}): Promise<(db: Db) => Promise<void>> {
  const { tx, tenantId, siteId, orderId } = params;
  const excess = await loadWorkshopCreditExcess(
    tx,
    tenantId,
    siteId,
    orderId,
    params.billToCustomerId,
  );
  if (excess.length === 0) return () => Promise.resolve();

  const reason = params.reason?.trim();
  if (!reason) {
    const [first] = excess;
    throw new ConflictException({
      code: CREDIT_LIMIT_EXCEEDED_CODE,
      message: 'The credit limit of the customer is exceeded.',
      params: {
        orderId,
        payerName: first.payerName,
        limit: first.limit,
        used: first.used,
        documentAmount: first.documentAmount,
        currency: 'EUR',
      },
    });
  }
  return async (db) => {
    const actor = params.firebaseUid
      ? await db.user.findFirst({
          where: {
            firebaseUid: params.firebaseUid,
            active_tenant_id: tenantId,
          },
          select: { id: true },
        })
      : null;
    for (const { payerId, limit, used, documentAmount } of excess) {
      await params.auditService!.recordTenantMutation(
        {
          entityType: AUDIT_ENTITY,
          entityId: orderId,
          action: AuditLogAction.UPDATE,
          actorUserId: actor?.id ?? null,
          source: CREDIT_LIMIT_AUDIT_SOURCE,
          after: { customer_id: payerId, limit, used, documentAmount, reason },
        },
        db,
      );
    }
  };
}

/** Check and log in one transaction, the one that does the release. */
export async function assertWorkshopCreditAcknowledged(
  params: Parameters<typeof checkWorkshopCreditAcknowledged>[0],
): Promise<void> {
  const record = await checkWorkshopCreditAcknowledged(params);
  await record(params.tx);
}

/** Starting a task or giving it a mechanic releases its work to the shop. */
export async function assertTaskReleaseCreditAcknowledged(params: {
  tx: Db;
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
  dto: {
    status?: WorkshopTaskStatus;
    mechanicId?: string | null;
    creditLimitReason?: string;
  };
  firebaseUid?: string | null;
  auditService: AuditService;
}): Promise<void> {
  const { tx, tenantId, orderId, taskId, dto } = params;
  const starts = dto.status === WorkshopTaskStatus.IN_PROGRESS;
  if (!starts && !dto.mechanicId) return;
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      status: true,
      mechanic_id: true,
      workshop_order: { select: { status: true } },
    },
  });
  if (!task) return;
  const releasing =
    (starts && task.status !== WorkshopTaskStatus.IN_PROGRESS) ||
    (!!dto.mechanicId && dto.mechanicId !== task.mechanic_id);
  // A booked order leaves the appointment once a task of it starts.
  const open = [WorkshopOrderStatus.SCHEDULED, ...CREDIT_LIMIT_OPEN_STATUSES];
  if (!releasing || !open.includes(task.workshop_order.status)) return;
  await assertWorkshopCreditAcknowledged({
    tx,
    tenantId,
    siteId: params.siteId,
    orderId,
    reason: dto.creditLimitReason,
    firebaseUid: params.firebaseUid,
    auditService: params.auditService,
  });
}
