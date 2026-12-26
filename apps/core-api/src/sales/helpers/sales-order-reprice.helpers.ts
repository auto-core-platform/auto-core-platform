import { PriceSource, type Prisma } from '@prisma/client';
import {
  linePriceFields,
  type PricingContext,
  type PricingDb,
} from '../../parts-pricing/parts-pricing.load.js';
import {
  repriceLines,
  type ClientLine,
} from '../../parts-pricing/reprice-lines.js';

type StoredPrice = {
  id: string;
  unit_price: Prisma.Decimal;
  line_discount_value: Prisma.Decimal | null;
};

function keepsStoredPrice(line: ClientLine, stored: StoredPrice): boolean {
  return (
    stored.unit_price.equals(line.unit_price) &&
    Number(stored.line_discount_value ?? 0) === (line.line_discount_value ?? 0)
  );
}

/**
 * AUT-4354: saving an existing line without a price change is not a creation, so its price and reason stay. New lines
 * and lines recalculated on purpose (another price with a source other than MANUAL) are priced by the server.
 */
export async function repriceOrderLines<T extends ClientLine & { id?: string }>(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  lines: readonly T[],
  storedLines: readonly StoredPrice[],
) {
  const stored = new Map(storedLines.map((line) => [line.id, line]));
  const kept = new Set(
    lines.filter((line) => {
      const before = line.id ? stored.get(line.id) : undefined;
      return before && keepsStoredPrice(line, before);
    }),
  );
  const priced = await repriceLines(
    db,
    tenantId,
    context,
    lines.map((line) =>
      kept.has(line) ? { ...line, price_source: PriceSource.MANUAL } : line,
    ),
  );
  return {
    priceChanged: priced.some((line) => line.price_changed),
    lines: priced.map(({ reason, ...line }, index) => ({
      ...(line as unknown as T),
      ...(kept.has(lines[index])
        ? {}
        : { reason: reason ?? linePriceFields() }),
    })),
  };
}
