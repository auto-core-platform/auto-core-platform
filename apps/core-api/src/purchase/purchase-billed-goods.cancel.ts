import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  PurchasePriceChoice,
  PurchaseShortageChoice,
} from '@prisma/client';

import {
  BILLED_GOODS_ERROR_CODES,
  BILLED_LINES_SELECT,
  BILLED_STATUSES,
  billedNotReceived,
} from './purchase-billed-goods.helpers.js';
import { setReleasedQuantity } from './purchase-billed-goods.release.js';

import Decimal = Prisma.Decimal;

export type CancelledGoods = {
  itemId: string;
  /** Quantity still expected from the supplier after the change; 0 when the line is cancelled. */
  stillExpected: Prisma.Decimal.Value;
};

async function loadWaitingLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemIds: string[],
) {
  return tx.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: itemIds },
      OR: [
        { shortage_choice: PurchaseShortageChoice.GOODS_FOLLOW },
        { complaint_quantity: { gt: 0 } },
      ],
      purchase_invoice: {
        status: { in: BILLED_STATUSES },
        reversals: { none: {} },
      },
    },
    include: {
      purchase_order_item: {
        include: { purchase_invoice_lines: BILLED_LINES_SELECT },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}

type WaitingLine = Awaited<ReturnType<typeof loadWaitingLines>>[number];

type CancelledLine = {
  line: WaitingLine;
  /** Complained about before and still counted as billed: released without asking again. */
  known: Decimal;
  /** Still awaited until now: needs the complaint. */
  fresh: Decimal;
};

/** Billed quantity of each order line that will never come. */
function goneByItem(
  lines: WaitingLine[],
  changes: readonly CancelledGoods[],
): Map<string, Decimal> {
  const gone = new Map<string, Decimal>();
  for (const { purchase_order_item: item } of lines) {
    if (!item) continue;
    const change = changes.find((c) => c.itemId === item.id);
    gone.set(
      item.id,
      billedNotReceived(item).minus(change?.stillExpected ?? 0),
    );
  }
  return gone;
}

/** Takes up to `wanted` of the gone quantity of the line's order line. */
function take(
  gone: Map<string, Decimal>,
  line: WaitingLine,
  wanted: Decimal,
): Decimal {
  const itemId = line.purchase_order_item_id ?? '';
  const open = gone.get(itemId) ?? new Decimal(0);
  const quantity = Decimal.max(Decimal.min(open, wanted), 0);
  gone.set(itemId, open.minus(quantity));
  return quantity;
}

/** How much of each waiting line's goods will never come: complained pieces first, then newest bill first. */
function cancelledPerLine(
  lines: WaitingLine[],
  changes: readonly CancelledGoods[],
): CancelledLine[] {
  const gone = goneByItem(lines, changes);
  const complained = lines.map((line) => ({
    line,
    known: take(
      gone,
      line,
      line.complaint_quantity.minus(line.released_quantity),
    ),
  }));
  return complained
    .map((entry) => ({
      ...entry,
      fresh: take(
        gone,
        entry.line,
        entry.line.shortage_quantity.minus(entry.line.complaint_quantity),
      ),
    }))
    .filter((entry) => entry.known.plus(entry.fresh).gt(0));
}

/** A price already complained about is credited on the billed quantity, so missing pieces count at order price. */
function creditPrice(line: WaitingLine): Decimal {
  const cost = line.purchase_order_item?.unit_cost;
  return line.price_choice === PurchasePriceChoice.COMPLAINT && cost != null
    ? Decimal.min(line.unit_price, cost)
    : line.unit_price;
}

function complaintData(line: WaitingLine, fresh: Decimal) {
  if (fresh.isZero()) return {};
  const net = fresh.times(creditPrice(line)).toDecimalPlaces(2);
  const tax = net.times(line.tax_rate).div(100).toDecimalPlaces(2);
  const complained = line.complaint_quantity.plus(fresh);
  return {
    // The line keeps waiting while a part of its goods can still follow.
    ...(complained.gte(line.shortage_quantity)
      ? { shortage_choice: PurchaseShortageChoice.COMPLAINT }
      : {}),
    complaint_quantity: complained,
    expected_credit: { increment: net.plus(tax) },
  };
}

async function openComplaint(
  tx: Prisma.TransactionClient,
  tenantId: string,
  { line, known, fresh }: CancelledLine,
): Promise<void> {
  const cut = known.plus(fresh);
  await tx.purchaseInvoiceLine.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: {
      ...complaintData(line, fresh),
      cancelled_quantity: line.cancelled_quantity.plus(cut),
    },
  });
  // Cancelled goods stop counting as billed at once.
  await setReleasedQuantity(
    tx,
    tenantId,
    line,
    line.released_quantity.plus(cut),
  );
}

/**
 * AUT-4594: goods a posted bill waits for are cancelled on the order. The user must choose the complaint, which
 * opens the expected credit over the goods that will not come.
 */
export async function complainAboutCancelledGoods(
  tx: Prisma.TransactionClient,
  tenantId: string,
  changes: readonly CancelledGoods[],
  complaintChosen: boolean,
): Promise<void> {
  if (changes.length === 0) return;
  const lines = await loadWaitingLines(
    tx,
    tenantId,
    changes.map((change) => change.itemId),
  );
  const cancelled = cancelledPerLine(lines, changes);
  const quantity = cancelled.reduce(
    (sum, entry) => sum.plus(entry.fresh),
    new Decimal(0),
  );
  if (quantity.gt(0) && !complaintChosen) {
    throw new ConflictException({
      code: BILLED_GOODS_ERROR_CODES.ORDER_BILLED_NOT_RECEIVED,
      message: `${quantity.toString()} pcs are billed but not delivered. Open a complaint to cancel them.`,
      quantity: quantity.toString(),
    });
  }
  for (const entry of cancelled) {
    await openComplaint(tx, tenantId, entry);
  }
}
