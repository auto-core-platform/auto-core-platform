import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, WorkshopPartLineExecutionStatus } from '@prisma/client';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import {
  ESTIMATE_TOTAL_TOO_LARGE,
  MAX_ESTIMATE_TOTAL,
} from './workshop-document-total-cap.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';

/**
 * Upper bound for the pre-check while lines are entered: the highest standard rate of the supported countries (AT).
 * The documents themselves are priced with the rate of their legal entity and checked against the cap again.
 */
const CAP_VAT_RATE = new Prisma.Decimal(
  resolveCountryPack('AT').defaultVatRate,
);

/** Cancelled part lines keep their amounts but estimate and invoice leave them out, so the cap leaves them out too. */
const NOT_CANCELLED = {
  OR: [
    { part_execution_status: null },
    {
      part_execution_status: { not: WorkshopPartLineExecutionStatus.CANCELLED },
    },
  ],
};

type LineAmounts = {
  quantity: Prisma.Decimal.Value;
  unitPrice: Prisma.Decimal.Value;
  grossUnitPrice?: Prisma.Decimal.Value | null;
};

/** Net and gross sum of the lines at the cap VAT rate; a line priced gross counts as entered in gross (as on the document). */
export function sumLineTotals(lines: LineAmounts[]): {
  net: Prisma.Decimal;
  gross: Prisma.Decimal;
} {
  const factor = new Prisma.Decimal(1).plus(CAP_VAT_RATE.div(100));
  let net = new Prisma.Decimal(0);
  let gross = new Prisma.Decimal(0);
  for (const line of lines) {
    const quantity = new Prisma.Decimal(line.quantity);
    if (line.grossUnitPrice != null) {
      const amount = quantity.times(new Prisma.Decimal(line.grossUnitPrice));
      gross = gross.plus(amount);
      net = net.plus(amount.div(factor));
    } else {
      const amount = quantity.times(new Prisma.Decimal(line.unitPrice));
      net = net.plus(amount);
      gross = gross.plus(amount.times(factor));
    }
  }
  return { net, gross };
}

/**
 * Rejects a line sum above the document cap, so an overflow is caught when the line is entered (line editor, catalog,
 * package and MCP). Net and gross are both checked, like `assertDocumentTotalsWithinCap` at preview and send.
 */
export function assertLineSumWithinCap(lines: LineAmounts[]): void {
  const { net, gross } = sumLineTotals(lines);
  if (
    net.greaterThan(MAX_ESTIMATE_TOTAL) ||
    gross.greaterThan(MAX_ESTIMATE_TOTAL)
  ) {
    throw new UnprocessableEntityException({
      code: ESTIMATE_TOTAL_TOO_LARGE,
      message: 'The total of the order lines exceeds the allowed maximum.',
    });
  }
}

/**
 * Lines of the other tasks of the order plus the lines about to replace this task's lines. Locks every task of the order
 * first, so two saves on different tasks cannot pass the cap together; call it inside the write transaction.
 */
export async function assertOrderLineSumWithinCap(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    taskId: string;
    items: Array<{
      qty: number;
      unitPrice: number;
      grossUnitPrice?: number | null;
    }>;
  },
): Promise<void> {
  await lockOrderTasks(tx, input);
  const others = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: input.tenantId,
      workshop_task: {
        is: { workshop_order_id: input.orderId, id: { not: input.taskId } },
      },
      ...NOT_CANCELLED,
    },
    select: { quantity: true, unit_price: true, gross_unit_price: true },
  });
  assertLineSumWithinCap([
    ...others.map((line) => ({
      quantity: line.quantity,
      unitPrice: line.unit_price,
      grossUnitPrice: line.gross_unit_price,
    })),
    ...input.items.map((item) => ({
      quantity: item.qty,
      unitPrice: item.unitPrice,
      grossUnitPrice: item.grossUnitPrice,
    })),
  ]);
}

/** Reads the amounts of a line about to be created (Decimal, number or string columns). */
export function toCapAmounts(line: {
  quantity: unknown;
  unit_price?: unknown;
  gross_unit_price?: unknown;
}) {
  const num = (value: unknown) => (value == null ? null : Number(value));
  return {
    quantity: Number(line.quantity),
    unit_price: num(line.unit_price),
    gross_unit_price: num(line.gross_unit_price),
  };
}

/** Lines added to an order (catalog, package, MCP) on top of every line it already has. */
export async function assertOrderLineSumWithinCapAfterAdd(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    orderId: string;
    added: Array<{
      quantity: Prisma.Decimal.Value;
      unit_price?: Prisma.Decimal.Value | null;
      gross_unit_price?: Prisma.Decimal.Value | null;
    }>;
  },
): Promise<void> {
  await lockOrderTasks(tx, input);
  const existing = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: input.tenantId,
      workshop_task: { is: { workshop_order_id: input.orderId } },
      ...NOT_CANCELLED,
    },
    select: { quantity: true, unit_price: true, gross_unit_price: true },
  });
  const toAmounts = (line: {
    quantity: Prisma.Decimal.Value;
    unit_price?: Prisma.Decimal.Value | null;
    gross_unit_price?: Prisma.Decimal.Value | null;
  }) => ({
    quantity: line.quantity,
    unitPrice: line.unit_price ?? 0,
    grossUnitPrice: line.gross_unit_price,
  });
  assertLineSumWithinCap([
    ...existing.map(toAmounts),
    ...input.added.map(toAmounts),
  ]);
}

/** Locks every task of the order in id order, so two writes on different tasks cannot pass the cap together. */
async function lockOrderTasks(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; orderId: string; siteId: string },
): Promise<void> {
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: input.tenantId, workshop_order_id: input.orderId },
    select: { id: true },
  });
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId: input.tenantId,
    ids: tasks.map((task) => task.id),
    siteId: input.siteId,
  });
}
