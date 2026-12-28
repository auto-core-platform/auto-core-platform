import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

/** Longest catalog supersession chain that is followed; a longer one is treated as ending there. */
const MAX_SUCCESSOR_HOPS = 25;

/** Reads the direct successor of an article, or null. */
export type NextSuccessor = (itemId: string) => Promise<string | null>;

/** The article followed along `superseded_by` (itself first), stopping on a circle. */
export async function successorChain(
  startId: string,
  next: NextSuccessor,
): Promise<string[]> {
  const chain = [startId];
  for (let hop = 0; hop < MAX_SUCCESSOR_HOPS; hop += 1) {
    const successor = await next(chain[chain.length - 1]);
    if (!successor || chain.includes(successor)) break;
    chain.push(successor);
  }
  return chain;
}

export type PriceDecision = 'KEEP' | 'NEW';

export type LinePriceInput = {
  /** Net value the replaced units were agreed at. */
  agreedTotal: Decimal;
  /** New quantity and list price per new part, in order. */
  parts: ReadonlyArray<{ quantity: Decimal; listPrice: Decimal }>;
  /** The customer approved an estimate or an offer. */
  approved: boolean;
  decision?: PriceDecision;
};

export type LinePrice = {
  unitPrice: Decimal;
  /** Set on the first line while the customer price stays although the list price differs. */
  listPrice: Decimal | null;
  /** The unit price differs from the one before (stored gross price is stale then). */
  changed: boolean;
};

const money = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_DOWN);

const listTotalOf = (parts: LinePriceInput['parts']) =>
  parts.reduce(
    (sum, part) => sum.add(part.listPrice.mul(part.quantity)),
    new Decimal(0),
  );

/** True when the clerk must choose: nothing was approved, nothing was chosen and the new parts cost more. */
export function needsPriceChoice(input: LinePriceInput): boolean {
  return (
    !input.approved &&
    input.decision === undefined &&
    listTotalOf(input.parts).gt(input.agreedTotal)
  );
}

/**
 * Prices of the new lines. An approved price stays: the first new part carries the whole agreed value (rounded
 * down, so never higher), further parts cost nothing. Without approval `NEW` takes the list prices.
 */
export function replacementLinePrices(
  input: LinePriceInput,
  oldUnitPrice: Decimal,
): LinePrice[] {
  if (!input.approved && input.decision === 'NEW') {
    return input.parts.map((part) => ({
      unitPrice: part.listPrice,
      listPrice: null,
      changed: !part.listPrice.eq(oldUnitPrice),
    }));
  }
  const listPerUnit = money(
    listTotalOf(input.parts).div(input.parts[0].quantity),
  );
  return input.parts.map((part, index) => {
    const unitPrice =
      index === 0
        ? money(input.agreedTotal.div(part.quantity))
        : new Decimal(0);
    return {
      unitPrice,
      listPrice: index === 0 && !listPerUnit.eq(unitPrice) ? listPerUnit : null,
      changed: !unitPrice.eq(oldUnitPrice),
    };
  });
}

/** AUT-3889: the part of a flat job line discount that belongs to `moved` of the line's units. */
export function movedDiscount(
  discount: Decimal,
  moved: Decimal,
  lineQuantity: Decimal,
): Decimal {
  return discount
    .mul(Decimal.min(moved, lineQuantity))
    .div(lineQuantity)
    .toDecimalPlaces(2);
}

/**
 * Splits a flat discount by line amount, to the cent. No line gets more than it costs: what no longer fits the new
 * lines is dropped.
 */
export function splitFlatDiscount(
  discount: Decimal,
  lineAmounts: readonly Decimal[],
): Decimal[] {
  const amounts = lineAmounts.map((amount) => amount.toDecimalPlaces(2));
  const total = amounts.reduce((sum, a) => sum.add(a), new Decimal(0));
  const pool = Decimal.min(discount, total);
  let covered = new Decimal(0);
  let given = new Decimal(0);
  return amounts.map((amount) => {
    if (total.isZero()) return new Decimal(0);
    covered = covered.add(amount);
    const upTo = pool.mul(covered).div(total).toDecimalPlaces(2);
    const share = upTo.sub(given);
    given = upTo;
    return share;
  });
}

/** New quantity of a part for `moved` of the `units` old units it replaces, to the column's 3 places. */
export function shareOfQuantity(
  partQuantity: Decimal,
  moved: Decimal,
  units: Decimal,
): Decimal {
  return partQuantity.mul(moved).div(units).toDecimalPlaces(3);
}
