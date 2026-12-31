import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  PurchaseOrderStatus,
  PurchasePriceChoice,
  PurchaseShortageChoice,
} from '@prisma/client';

import Decimal = Prisma.Decimal;

/** AUT-4594: the supplier bill says more (or a higher price) than the order and the deliveries. */
export const BILLED_GOODS_ERROR_CODES = {
  CHOICE_REQUIRED: 'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
  GOODS_WILL_NOT_FOLLOW: 'PURCHASE_INVOICE_GOODS_WILL_NOT_FOLLOW',
  ORDER_BILLED_NOT_RECEIVED: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED',
} as const;

/** Orders that still take a goods receipt. */
const RECEIVABLE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

/** Bills that count as billed: posted or paid, not drafts and not cancelled. */
export const BILLED_STATUSES: PurchaseInvoiceStatus[] = [
  PurchaseInvoiceStatus.POSTED,
  PurchaseInvoiceStatus.PAID,
];

const zero = () => new Decimal(0);
const money = (value: Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const positive = (value: Decimal) => Decimal.max(value, 0);

export type DifferenceLine = {
  id: string;
  purchase_order_item_id: string | null;
  description: string;
  quantity: Decimal;
  unit_price: Decimal;
  tax_rate: Decimal;
};

export type DifferenceOrderItem = {
  id: string;
  quantity_received: Decimal;
  /** Lines of posted and paid bills (`BILLED_LINES_SELECT`); drafts are not billed. */
  purchase_invoice_lines: NonNullable<
    BilledOrderItem['purchase_invoice_lines']
  >;
  unit_cost: Decimal | null;
  cost_estimated?: boolean;
  purchase_order: { status: PurchaseOrderStatus };
};

export type BillDifference = {
  purchaseOrderItemId: string;
  description: string;
  billedQuantity: Decimal;
  /** Billed but not delivered. */
  shortageQuantity: Decimal;
  /** Net amount above the order price; 0 = price as ordered or lower. */
  priceExcess: Decimal;
  /** False when the order takes no more receipts: the goods will not come. */
  goodsCanFollow: boolean;
};

export type DifferenceChoice = {
  purchaseOrderItemId?: string;
  /** AUT-4881: the difference is on a line that names this car. */
  vehiclePurchaseId?: string;
  shortageChoice?: PurchaseShortageChoice;
  priceChoice?: PurchasePriceChoice;
};

export type LineDifferenceUpdate = {
  lineId: string;
  data: {
    shortage_quantity: Decimal;
    shortage_choice: PurchaseShortageChoice | null;
    price_choice: PurchasePriceChoice | null;
    complaint_quantity: Decimal;
    expected_credit: Decimal;
  };
};

function linesByOrderItem<T extends { purchase_order_item_id: string | null }>(
  lines: readonly T[],
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const line of lines) {
    const key = line.purchase_order_item_id;
    if (!key) continue;
    grouped.set(key, [...(grouped.get(key) ?? []), line]);
  }
  return grouped;
}

const priceAbove = (line: DifferenceLine, cost: Decimal | null): Decimal =>
  cost === null ? zero() : positive(line.unit_price.minus(cost));

/** An estimated cost (receipt without an order, AUT-4595) is not a price of the order. */
const orderPrice = (item: DifferenceOrderItem): Decimal | null =>
  item.cost_estimated ? null : item.unit_cost;

function differenceOf(
  item: DifferenceOrderItem,
  lines: DifferenceLine[],
): BillDifference | null {
  const billed = lines.reduce((sum, line) => sum.plus(line.quantity), zero());
  // Delivered and not billed by another bill. The bill being checked is still a draft.
  const available = positive(
    item.quantity_received.minus(billedQuantity(item)),
  );
  const shortage = positive(billed.minus(available));
  const priceExcess = money(
    lines.reduce(
      (sum, line) =>
        sum.plus(priceAbove(line, orderPrice(item)).times(line.quantity)),
      zero(),
    ),
  );
  if (shortage.isZero() && priceExcess.isZero()) return null;
  return {
    purchaseOrderItemId: item.id,
    description: lines[0].description,
    billedQuantity: billed,
    shortageQuantity: shortage,
    priceExcess,
    goodsCanFollow: RECEIVABLE_ORDER_STATUSES.includes(
      item.purchase_order.status,
    ),
  };
}

/** Per order line of the bill: what is billed but not delivered, and what is billed above the order price. */
export function findBillDifferences(
  lines: readonly DifferenceLine[],
  items: ReadonlyMap<string, DifferenceOrderItem>,
): BillDifference[] {
  return [...linesByOrderItem(lines)].flatMap(([itemId, itemLines]) => {
    const item = items.get(itemId);
    const difference = item ? differenceOf(item, itemLines) : null;
    return difference ? [difference] : [];
  });
}

function refuse(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

function isChoiceMissing(
  difference: BillDifference,
  choice: DifferenceChoice | undefined,
): boolean {
  if (difference.shortageQuantity.gt(0) && !choice?.shortageChoice) return true;
  return difference.priceExcess.gt(0) && !choice?.priceChoice;
}

function assertChoiceMade(
  difference: BillDifference,
  choice: DifferenceChoice | undefined,
): void {
  if (isChoiceMissing(difference, choice)) {
    refuse(
      BILLED_GOODS_ERROR_CODES.CHOICE_REQUIRED,
      'Choose for every difference before posting.',
    );
  }
  const waitsForGoods =
    choice?.shortageChoice === PurchaseShortageChoice.GOODS_FOLLOW;
  if (
    waitsForGoods &&
    difference.shortageQuantity.gt(0) &&
    !difference.goodsCanFollow
  ) {
    refuse(
      BILLED_GOODS_ERROR_CODES.GOODS_WILL_NOT_FOLLOW,
      'The purchase order takes no more goods: open a complaint.',
    );
  }
}

/** Gross amount of `quantity` at `unitPrice` with the VAT rate of the line. */
function gross(net: Decimal, taxRate: Decimal): Decimal {
  const rounded = money(net);
  return rounded.plus(money(rounded.times(taxRate).div(100)));
}

function lineUpdate(
  line: DifferenceLine,
  shortage: Decimal,
  cost: Decimal | null,
  choice: DifferenceChoice,
): LineDifferenceUpdate {
  const complained =
    choice.shortageChoice === PurchaseShortageChoice.COMPLAINT
      ? shortage
      : zero();
  const excess = priceAbove(line, cost);
  const priceNet =
    choice.priceChoice === PurchasePriceChoice.COMPLAINT
      ? excess.times(line.quantity.minus(complained))
      : zero();
  return {
    lineId: line.id,
    data: {
      shortage_quantity: shortage,
      shortage_choice: shortage.gt(0) ? (choice.shortageChoice ?? null) : null,
      price_choice: excess.gt(0) ? (choice.priceChoice ?? null) : null,
      complaint_quantity: complained,
      expected_credit: gross(
        complained.times(line.unit_price).plus(priceNet),
        line.tax_rate,
      ),
    },
  };
}

/** The shortage of an order line is carried by its last bill lines. */
function updatesForItem(
  lines: DifferenceLine[],
  item: DifferenceOrderItem,
  difference: BillDifference,
  choice: DifferenceChoice,
): LineDifferenceUpdate[] {
  let open = difference.shortageQuantity;
  return [...lines].reverse().map((line) => {
    const shortage = Decimal.min(open, line.quantity);
    open = open.minus(shortage);
    return lineUpdate(line, shortage, orderPrice(item), choice);
  });
}

/** What to store on the bill lines; refuses a missing or impossible choice. */
export function resolveDifferenceChoices(
  lines: readonly DifferenceLine[],
  items: ReadonlyMap<string, DifferenceOrderItem>,
  choices: readonly DifferenceChoice[],
): LineDifferenceUpdate[] {
  const byItem = new Map(
    choices.map((choice) => [choice.purchaseOrderItemId, choice]),
  );
  const grouped = linesByOrderItem(lines);
  return findBillDifferences(lines, items).flatMap((difference) => {
    const id = difference.purchaseOrderItemId;
    const choice = byItem.get(id);
    assertChoiceMade(difference, choice);
    return updatesForItem(
      grouped.get(id) ?? [],
      items.get(id) as DifferenceOrderItem,
      difference,
      choice as DifferenceChoice,
    );
  });
}

/** Include for an order line: what posted bills have billed of it. */
export const BILLED_LINES_SELECT = {
  where: {
    // A reversed bill and its counter-entry cancel out: neither counts.
    purchase_invoice: {
      status: { in: BILLED_STATUSES },
      reverses_invoice_id: null,
      reversals: { none: {} },
    },
  },
  select: { quantity: true, released_quantity: true },
} satisfies Prisma.PurchaseOrderItem$purchase_invoice_linesArgs;

type BilledOrderItem = {
  quantity_received?: Prisma.Decimal.Value;
  purchase_invoice_lines?: ReadonlyArray<{
    quantity: Prisma.Decimal.Value;
    released_quantity?: Prisma.Decimal.Value;
  }>;
};

function billedQuantity(item: BilledOrderItem): Decimal {
  return (item.purchase_invoice_lines ?? []).reduce(
    (sum, line) => sum.plus(line.quantity).minus(line.released_quantity ?? 0),
    zero(),
  );
}

/** Billed by posted bills and not delivered yet. */
export function billedNotReceived(item: BilledOrderItem): Decimal {
  return positive(billedQuantity(item).minus(item.quantity_received ?? 0));
}

/** What of a bill line's shortage is still not delivered. */
export function missingQuantity(line: {
  shortage_quantity?: Prisma.Decimal.Value;
  released_quantity?: Prisma.Decimal.Value;
  purchase_order_item?: BilledOrderItem | null;
}): Decimal {
  if (!line.purchase_order_item) return zero();
  return Decimal.min(
    positive(
      new Decimal(line.shortage_quantity ?? 0).minus(
        line.released_quantity ?? 0,
      ),
    ),
    billedNotReceived(line.purchase_order_item),
  );
}

type CreditedBill = {
  id: string;
  lines: ReadonlyArray<{ expected_credit?: Prisma.Decimal.Value }>;
  vendorCreditNotes?: ReadonlyArray<{ total_amount: Prisma.Decimal.Value }>;
  payments?: ReadonlyArray<{
    amount: Prisma.Decimal.Value;
    cancelled_at: Date | null;
    vendor_credit_note?: { purchase_invoice_id?: string | null } | null;
  }>;
};

export function expectedCredit(bill: CreditedBill): Decimal {
  return bill.lines.reduce(
    (sum, line) => sum.plus(line.expected_credit ?? 0),
    zero(),
  );
}

/**
 * Expected credit no supplier credit covers yet. A credit note for this bill closes it, and so does the offset of
 * a credit note that names no bill.
 */
export function openExpectedCredit(bill: CreditedBill): Decimal {
  const named = (bill.vendorCreditNotes ?? []).reduce(
    (sum, note) => sum.plus(note.total_amount),
    zero(),
  );
  const offset = (bill.payments ?? []).reduce(
    (sum, payment) =>
      !payment.cancelled_at &&
      payment.vendor_credit_note &&
      !payment.vendor_credit_note.purchase_invoice_id
        ? sum.plus(payment.amount)
        : sum,
    zero(),
  );
  return positive(expectedCredit(bill).minus(named).minus(offset));
}
