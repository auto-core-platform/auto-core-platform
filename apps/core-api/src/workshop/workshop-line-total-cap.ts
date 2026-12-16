import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/** PP cap for document totals (estimate and invoice), AUT-2495. Inside the Decimal(10,2) `total_*` columns. */
export const MAX_ESTIMATE_TOTAL = new Prisma.Decimal('9999999.99');
export const ESTIMATE_TOTAL_TOO_LARGE = 'ESTIMATE_TOTAL_TOO_LARGE';

type LineAmounts = {
  quantity: Prisma.Decimal.Value;
  unitPrice: Prisma.Decimal.Value;
  grossUnitPrice?: Prisma.Decimal.Value | null;
};

/** Pre-tax sum of the lines (a gross price counts as entered). */
export function sumLineAmounts(lines: LineAmounts[]): Prisma.Decimal {
  return lines.reduce(
    (sum, line) =>
      sum.plus(
        new Prisma.Decimal(line.quantity).times(
          new Prisma.Decimal(line.grossUnitPrice ?? line.unitPrice),
        ),
      ),
    new Prisma.Decimal(0),
  );
}

/**
 * Rejects a save whose order-wide line sum is above the document cap, so an overflow is caught when the line is
 * entered. The sum is taken before tax and only covers the line editor; the document totals (with tax) are checked
 * by `assertDocumentTotalsWithinCap` in the preview and at send, which also covers every other way lines get created.
 */
export function assertLineSumWithinCap(lines: LineAmounts[]): void {
  if (sumLineAmounts(lines).greaterThan(MAX_ESTIMATE_TOTAL)) {
    throw new UnprocessableEntityException({
      code: ESTIMATE_TOTAL_TOO_LARGE,
      message: 'The total of the order lines exceeds the allowed maximum.',
    });
  }
}

/** Lines of the other tasks of the order plus the lines about to replace this task's lines. */
export async function assertOrderLineSumWithinCap(
  prisma: Pick<PrismaService, 'workshopTaskLineItem'>,
  input: {
    tenantId: string;
    orderId: string;
    taskId: string;
    items: Array<{
      qty: number;
      unitPrice: number;
      grossUnitPrice?: number | null;
    }>;
  },
): Promise<void> {
  const others = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: input.tenantId,
      workshop_task: {
        is: { workshop_order_id: input.orderId, id: { not: input.taskId } },
      },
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
  prisma: Pick<PrismaService, 'workshopTaskLineItem'>,
  input: {
    tenantId: string;
    orderId: string;
    added: Array<{
      quantity: Prisma.Decimal.Value;
      unit_price?: Prisma.Decimal.Value | null;
      gross_unit_price?: Prisma.Decimal.Value | null;
    }>;
  },
): Promise<void> {
  const existing = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: input.tenantId,
      workshop_task: { is: { workshop_order_id: input.orderId } },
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

/** 422 `ESTIMATE_TOTAL_TOO_LARGE` when the document net or gross total is above the cap (preview and send). */
export function assertDocumentTotalsWithinCap(totals: {
  total_net: string;
  total_gross: string;
}): void {
  const tooLarge = [totals.total_net, totals.total_gross].some((total) =>
    new Prisma.Decimal(total).greaterThan(MAX_ESTIMATE_TOTAL),
  );
  if (tooLarge) {
    throw new UnprocessableEntityException({
      code: ESTIMATE_TOTAL_TOO_LARGE,
      message: 'The estimate total exceeds the allowed maximum.',
    });
  }
}
