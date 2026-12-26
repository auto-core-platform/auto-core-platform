import { PriceSource, Prisma } from '@prisma/client';
import {
  linePriceFields,
  priceParts,
  type LinePriceFields,
  type PricingContext,
  type PricingDb,
} from './parts-pricing.load.js';

/**
 * AUT-4354: what a client sends with a line. A line without a source (older clients) or marked MANUAL keeps its
 * price; every other part line is priced by the server when it is created.
 */
export type ClientLine = {
  catalog_item_id?: string | null;
  price_source?: PriceSource | null;
  unit_price: number;
  line_discount_type?: 'PERCENTAGE' | 'FLAT_AMOUNT' | null;
  line_discount_value?: number | null;
};

export type RepricedLine<T> = T & {
  reason: LinePriceFields;
  /** The server's price differs from the one the client showed. */
  price_changed: boolean;
};

export function isServerPriced(line: ClientLine): boolean {
  return (
    !!line.catalog_item_id &&
    !!line.price_source &&
    line.price_source !== PriceSource.MANUAL
  );
}

const sameAmount = (a: number | null | undefined, b: number) =>
  new Prisma.Decimal(a ?? 0).equals(b);

/** Prices new lines of one document; lines that are not server-priced are returned as sent, marked MANUAL. */
export async function repriceLines<T extends ClientLine>(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  lines: readonly T[],
): Promise<RepricedLine<T>[]> {
  const prices = await priceParts(
    db,
    tenantId,
    context,
    lines.filter(isServerPriced).map((line) => line.catalog_item_id!),
  );
  const now = new Date();
  return lines.map((line) => {
    const price = isServerPriced(line)
      ? prices.get(line.catalog_item_id!)
      : undefined;
    if (!price) {
      return {
        ...line,
        reason: linePriceFields(undefined, now),
        price_changed: false,
      };
    }
    const unitPrice = price.unitPrice.toNumber();
    const discount = price.discountPercent.toNumber();
    return {
      ...line,
      unit_price: unitPrice,
      line_discount_type: discount > 0 ? ('PERCENTAGE' as const) : null,
      line_discount_value: discount > 0 ? discount : null,
      reason: linePriceFields(price, now),
      price_changed:
        !sameAmount(line.unit_price, unitPrice) ||
        !sameAmount(line.line_discount_value, discount),
    };
  });
}
