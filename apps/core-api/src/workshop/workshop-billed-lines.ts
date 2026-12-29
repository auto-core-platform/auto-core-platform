import { ConflictException } from '@nestjs/common';
import {
  DiscountType,
  CostBearer,
  InvoiceStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  effectiveLineCostBearer,
  splitGoodwillLine,
} from '../invoices/invoice-split.helpers.js';
import {
  billedLineFilter,
  invoicesOfCurrentRound,
  type BillingInvoice,
} from '../invoices/invoice-billing-rounds.helpers.js';
import {
  BILLING_INVOICE_STATUS,
  billedLineConflict,
} from './workshop-billed-line.guard.js';

export const WORKSHOP_COST_BEARER_BILLED_CODE = 'WORKSHOP_COST_BEARER_BILLED';
export const INVOICE_ORDER_HAS_UNBILLED_LINES_CODE =
  'INVOICE_ORDER_HAS_UNBILLED_LINES';

type BearerLine = {
  cost_bearer?: CostBearer | null;
  customer_share_pct?: Prisma.Decimal | number | string | null;
};

type TaskBearer = { cost_bearer?: CostBearer | null };

/**
 * What the issued invoices of an order lock. Which invoices bill their lines is defined in
 * `workshop-billed-line.guard.ts`.
 */
interface BilledState {
  /** Invoiced in the current billing round: no new line for them until the order is reopened. */
  bearers: Set<CostBearer>;
  /** Lines on any invoice that still counts: they cannot be changed. */
  lineIds: Set<string>;
  isBilled: ReturnType<typeof billedLineFilter>;
}

function costBearerBilled(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_COST_BEARER_BILLED_CODE,
    message:
      'The invoice for this cost bearer is already issued: no lines can be added to it.',
  });
}

async function loadBilledState(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: Prisma.WorkshopOrderWhereInput,
): Promise<BilledState | null> {
  const invoices = await tx.invoice.findMany({
    where: {
      tenant_id: tenantId,
      status: BILLING_INVOICE_STATUS,
      workshop_order: order,
    },
    select: {
      cost_bearer: true,
      billing_round: true,
      fully_credited_at: true,
      workshop_order: { select: { billing_round: true } },
      items: { select: { workshop_task_line_item_id: true } },
    },
  });
  if (invoices.length === 0) return null;
  const rounds = {
    billing_round: invoices[0].workshop_order?.billing_round,
    invoices,
  };
  return {
    bearers: new Set(
      invoicesOfCurrentRound(rounds).map((invoice) => invoice.cost_bearer),
    ),
    lineIds: new Set(
      invoices
        .filter((invoice) => !invoice.fully_credited_at)
        .flatMap((invoice) => invoice.items)
        .flatMap((item) => item.workshop_task_line_item_id ?? []),
    ),
    isBilled: billedLineFilter(rounds),
  };
}

/** AUT-4749: the lines of an order that are on an issued invoice; their price never changes. */
export async function billedLineIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<ReadonlySet<string>> {
  const billed = await loadBilledState(tx, tenantId, { id: orderId });
  return billed?.lineIds ?? new Set();
}

const orderOfTask = (taskId: string): Prisma.WorkshopOrderWhereInput => ({
  tasks: { some: { id: taskId } },
});

/** The cost bearers a line is (or would be) invoiced to; a goodwill line is shared by its customer percentage. */
function lineCostBearers(task: TaskBearer, line: BearerLine): CostBearer[] {
  const bearer = effectiveLineCostBearer(task, line);
  if (bearer !== CostBearer.GOODWILL) return [bearer];
  const share = new Prisma.Decimal(line.customer_share_pct ?? 0);
  return [
    ...(share.gt(0) ? [CostBearer.CUSTOMER] : []),
    ...(share.lt(100) ? [CostBearer.GOODWILL] : []),
  ];
}

const touchesBilled = (billed: BilledState, bearers: CostBearer[]) =>
  bearers.some((bearer) => billed.bearers.has(bearer));

/** True when a new line with these bearer fields would belong to an issued invoice's cost bearer. */
export async function isCostBearerBilled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  line: BearerLine,
): Promise<boolean> {
  const billed = await loadBilledState(tx, tenantId, { id: orderId });
  return !!billed && touchesBilled(billed, lineCostBearers({}, line));
}

/** AUT-4050: refuses new lines for an already invoiced cost bearer. Call with the task row locked. */
export async function assertNewLineNotBilled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  line: BearerLine = {},
): Promise<void> {
  const billed = await loadBilledState(tx, tenantId, orderOfTask(taskId));
  if (!billed) return;
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId },
    select: { cost_bearer: true },
  });
  if (touchesBilled(billed, lineCostBearers(task ?? {}, line))) {
    throw costBearerBilled();
  }
}

async function loadTaskLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
) {
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId },
    select: {
      cost_bearer: true,
      line_items: {
        select: {
          id: true,
          type: true,
          item_no: true,
          description: true,
          quantity: true,
          unit_price: true,
          gross_unit_price: true,
          line_discount_type: true,
          line_discount_value: true,
          catalog_item_id: true,
          cost_bearer: true,
          customer_share_pct: true,
          tax_rate: true,
          tax_reason: true,
          part_execution_status: true,
        },
      },
    },
  });
  return new Map(
    (task?.line_items ?? []).map((line) => [
      line.id,
      {
        bearers:
          line.part_execution_status ===
          WorkshopPartLineExecutionStatus.CANCELLED
            ? []
            : lineCostBearers(task ?? {}, line),
        /** Everything an invoice shows of the line. */
        billing: [
          line.type,
          line.item_no,
          line.description,
          Number(line.quantity),
          Number(line.unit_price),
          line.catalog_item_id,
          Number(line.customer_share_pct ?? 0),
          line.tax_reason ?? '',
          ...discountTerms(line),
        ].join('|'),
        taxRate: line.tax_rate == null ? null : Number(line.tax_rate),
        gross:
          line.gross_unit_price == null ? null : Number(line.gross_unit_price),
      },
    ]),
  );
}

/** The discount of a line: value and, when there is one, whether it is percent or EUR (AUT-3889). */
function discountTerms(line: {
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
}) {
  const value = Number(line.line_discount_value ?? 0);
  return [value, value ? line.line_discount_type : ''];
}

type TaskLines = Awaited<ReturnType<typeof loadTaskLines>>;

function billedLineChanged(
  before: TaskLines,
  after: TaskLines,
  id: string,
): boolean {
  const was = before.get(id)!;
  const is = after.get(id);
  return (
    !is ||
    is.billing !== was.billing ||
    is.bearers.join() !== was.bearers.join() ||
    (was.gross !== null && is.gross !== was.gross) ||
    (was.taxRate !== null && is.taxRate !== was.taxRate)
  );
}

function assertBilledLinesUntouched(
  billed: BilledState,
  before: TaskLines,
  after: TaskLines,
): void {
  const changed = [...before.keys()].some(
    (id) => billed.lineIds.has(id) && billedLineChanged(before, after, id),
  );
  // A line that is new, or moved to another bearer, must not join an issued invoice's bearer.
  const added = [...after].some(([id, line]) => {
    const previous = before.get(id)?.bearers ?? [];
    return touchesBilled(
      billed,
      line.bearers.filter((bearer) => !previous.includes(bearer)),
    );
  });
  if (changed) throw billedLineConflict();
  if (added) throw costBearerBilled();
}

/**
 * AUT-4050: runs a change of a task's lines and rolls it back (by throwing inside the transaction) when it
 * touched an invoiced line or added work for an already invoiced cost bearer. Call with the task row locked.
 */
export async function guardBilledLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  change: () => Promise<void>,
): Promise<void> {
  const billed = await loadBilledState(tx, tenantId, orderOfTask(taskId));
  if (!billed) return change();
  const before = await loadTaskLines(tx, tenantId, taskId);
  await change();
  assertBilledLinesUntouched(
    billed,
    before,
    await loadTaskLines(tx, tenantId, taskId),
  );
}

/** The bearers that get a part of the line; a zero part appears on no invoice. */
function invoicedParts(task: TaskBearer, line: BearerLine & SplitLine) {
  const bearer = effectiveLineCostBearer(task, line);
  if (bearer !== CostBearer.GOODWILL) return [bearer];
  const parts = splitGoodwillLine(line);
  return [parts.customer, parts.goodwill].flatMap(
    (part) => part?.cost_bearer ?? [],
  );
}

type SplitLine = Parameters<typeof splitGoodwillLine>[0];

/**
 * AUT-4050: the order is only set to invoiced while no line of an already invoiced cost bearer is missing
 * on its invoice. Bearers without an invoice yet are checked by the draft checks.
 * AUT-4587: a line on a draft is not missing, its bearer can have one invoice per payer.
 */
export async function assertNoLineMissingOnIssuedInvoices(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: {
    id: string;
    billing_round?: number | null;
    invoices?: Array<BillingInvoice & { status: InvoiceStatus }> | null;
    tasks?: Array<
      TaskBearer & {
        line_items?: Array<
          BearerLine &
            SplitLine & {
              part_execution_status?: WorkshopPartLineExecutionStatus | null;
            }
        >;
      }
    >;
  },
): Promise<void> {
  const hasIssued = (order.invoices ?? []).some(
    (invoice) => invoice.status !== InvoiceStatus.DRAFT,
  );
  if (!hasIssued) return;
  const billed = await loadBilledState(tx, tenantId, { id: order.id });
  if (!billed) return;
  const isDrafted = billedLineFilter({
    billing_round: order.billing_round,
    invoices: (order.invoices ?? []).filter(
      (invoice) => invoice.status === InvoiceStatus.DRAFT,
    ),
  });
  const missing = (order.tasks ?? []).flatMap((task) =>
    (task.line_items ?? []).filter(
      (line) =>
        line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED &&
        invoicedParts(task, line).some(
          (bearer) =>
            billed.bearers.has(bearer) &&
            !billed.isBilled(line.id, bearer) &&
            !isDrafted(line.id, bearer),
        ),
    ),
  );
  if (missing.length === 0) return;
  throw new ConflictException({
    code: INVOICE_ORDER_HAS_UNBILLED_LINES_CODE,
    message:
      'The order has lines that are not on the issued invoice of their cost bearer. Remove them or change their cost bearer.',
    lines: missing.slice(0, 5).map((line) => line.description),
  });
}

/** What the checks below read of an order line. */
export const UNBILLED_LINE_SELECT = {
  id: true,
  description: true,
  quantity: true,
  unit_price: true,
  gross_unit_price: true,
  cost_bearer: true,
  customer_share_pct: true,
  part_execution_status: true,
} satisfies Prisma.WorkshopTaskLineItemSelect;

/**
 * AUT-2819: whether the order still has a line to bill: after a full credit note, a supplementary billing, or for a
 * cost bearer without an issued invoice. Same rule as the next draft (`billedLineFilter`), but a draft bills nothing yet.
 */
export function hasUnbilledLine(
  order: {
    billing_round: number;
    invoices: Array<BillingInvoice & { status: InvoiceStatus }>;
    tasks: Array<
      TaskBearer & {
        line_items: Array<
          BearerLine &
            SplitLine & {
              part_execution_status?: WorkshopPartLineExecutionStatus | null;
            }
        >;
      }
    >;
  },
  splitInvoicing: boolean,
): boolean {
  const isBilled = billedLineFilter({
    billing_round: order.billing_round,
    invoices: order.invoices.filter(
      ({ status }) =>
        status !== InvoiceStatus.DRAFT && status !== InvoiceStatus.CANCELLED,
    ),
  });
  // Without split invoicing one invoice carries every line, whoever bears its cost.
  const isOpen = (task: TaskBearer, line: BearerLine & SplitLine) =>
    splitInvoicing
      ? invoicedParts(task, line).some(
          (bearer) =>
            bearer !== CostBearer.INTERNAL && !isBilled(line.id, bearer),
        )
      : !isBilled(line.id);
  return order.tasks.some((task) =>
    task.line_items.some(
      (line) =>
        line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED && isOpen(task, line),
    ),
  );
}

/**
 * AUT-2954: whether work of the order is on none of these invoices that still count, drafts included.
 * With split invoicing, internal lines are settled internally and never reach an invoice.
 */
export async function hasLineOnNoValidInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  invoices: Array<{
    status: InvoiceStatus;
    fully_credited_at: Date | null;
    items: Array<{ workshop_task_line_item_id: string | null }>;
  }>,
  splitInvoicing: boolean,
): Promise<boolean> {
  const billed = new Set(
    invoices
      .filter(
        (invoice) =>
          invoice.status !== InvoiceStatus.CANCELLED &&
          !invoice.fully_credited_at,
      )
      .flatMap((invoice) => invoice.items)
      .map((item) => item.workshop_task_line_item_id),
  );
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      cost_bearer: true,
      line_items: {
        where: { tenant_id: tenantId },
        select: UNBILLED_LINE_SELECT,
      },
    },
  });
  return tasks.some((task) =>
    task.line_items.some(
      (line) =>
        line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED &&
        invoicedParts(task, line).some(
          (bearer) => !splitInvoicing || bearer !== CostBearer.INTERNAL,
        ) &&
        !billed.has(line.id),
    ),
  );
}
