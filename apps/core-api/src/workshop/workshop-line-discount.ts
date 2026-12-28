import { UnprocessableEntityException } from '@nestjs/common';
import {
  DiscountType,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';

/** AUT-3889: a line carries a discount in percent or a net EUR amount, never both. */
type SubmittedDiscount = {
  lineDiscountPercent?: number | null;
  lineDiscountAmount?: number | null;
};

type StoredDiscount = {
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | null;
};

/** Undefined keeps what is stored; 0 or null removes it (kept as 0 %, so a draft sees the removal). */
export function lineDiscountColumns({
  lineDiscountPercent,
  lineDiscountAmount,
}: SubmittedDiscount) {
  if (lineDiscountAmount) {
    return {
      line_discount_type: DiscountType.FLAT_AMOUNT,
      line_discount_value: new Prisma.Decimal(lineDiscountAmount),
    };
  }
  if (lineDiscountPercent === undefined && lineDiscountAmount === undefined) {
    return {};
  }
  return {
    line_discount_type: DiscountType.PERCENTAGE,
    line_discount_value: new Prisma.Decimal(lineDiscountPercent ?? 0),
  };
}

/** A new line stores a discount only when it has one. */
export function newLineDiscountColumns(item: SubmittedDiscount) {
  return lineDiscountColumns({
    lineDiscountPercent: item.lineDiscountPercent || undefined,
    lineDiscountAmount: item.lineDiscountAmount || undefined,
  });
}

export function changesDiscount(
  stored: StoredDiscount,
  item: SubmittedDiscount,
): boolean {
  const next = lineDiscountColumns(item);
  if (!next.line_discount_type) return false;
  const value = new Prisma.Decimal(stored.line_discount_value ?? 0);
  if (next.line_discount_value.isZero()) return !value.isZero();
  return (
    stored.line_discount_type !== next.line_discount_type ||
    !value.equals(next.line_discount_value)
  );
}

export function assertOneDiscountKind(items: readonly SubmittedDiscount[]) {
  if (
    items.some((item) => item.lineDiscountPercent && item.lineDiscountAmount)
  ) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_LINE_DISCOUNT_AMBIGUOUS',
      message: 'A line takes a discount in percent or in EUR, not both.',
    });
  }
}

/**
 * Called before a return or release lowers a line: a EUR discount belongs to the units, so the line keeps only its
 * share. A line that drops to 0 is cancelled and keeps what it had.
 */
export async function keepFlatDiscountShare(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineId: string,
  newQuantity: Prisma.Decimal,
): Promise<void> {
  if (newQuantity.lte(0)) return;
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: tenantId,
      id: lineId,
      line_discount_type: DiscountType.FLAT_AMOUNT,
    },
    select: { quantity: true, line_discount_value: true },
  });
  if (!line?.line_discount_value || newQuantity.gte(line.quantity)) return;
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: lineId },
    data: {
      line_discount_value: line.line_discount_value
        .mul(newQuantity)
        .div(line.quantity)
        .toDecimalPlaces(2),
    },
  });
}

/** Run after the write: a EUR discount above the line net (also after a lower quantity) rolls it back. */
export async function assertDiscountsWithinLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      line_discount_type: DiscountType.FLAT_AMOUNT,
      // A cancelled line (quantity 0) is not billed. A plain `not` would also drop lines without a status.
      OR: [
        { part_execution_status: null },
        {
          part_execution_status: {
            not: WorkshopPartLineExecutionStatus.CANCELLED,
          },
        },
      ],
    },
    select: {
      description: true,
      quantity: true,
      unit_price: true,
      line_discount_value: true,
    },
  });
  // To the cent, as the field checks it: 0,5 × 33,33 takes 16,67 €.
  const over = lines.find((line) =>
    line.line_discount_value?.gt(
      line.quantity.mul(line.unit_price).toDecimalPlaces(2),
    ),
  );
  if (over) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_LINE_DISCOUNT_TOO_HIGH',
      message: 'The discount is higher than the line amount.',
    });
  }
}

/** The stored discount as the order response shows it. */
export function lineDiscountResponseFields(line: StoredDiscount) {
  if (line.line_discount_value == null) return {};
  return line.line_discount_type === DiscountType.FLAT_AMOUNT
    ? { lineDiscountAmount: Number(line.line_discount_value) }
    : { lineDiscountPercent: Number(line.line_discount_value) };
}
