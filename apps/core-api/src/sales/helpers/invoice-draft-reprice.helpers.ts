import {
  repriceLines,
  type ClientLine,
} from '../../parts-pricing/reprice-lines.js';
import type {
  PricingContext,
  PricingDb,
} from '../../parts-pricing/parts-pricing.load.js';
import type { CreateInvoiceItemDto } from '../dto/create-invoice.dto.js';
import type { InvoiceLineInput } from './invoice-line-items.helpers.js';

/**
 * AUT-4354: a new part line of a draft is priced by the server unless it is manual. Lines the draft already has
 * (same article) keep their price and reason.
 */
export async function repriceDraftItems(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  items: readonly CreateInvoiceItemDto[],
  existing: readonly { catalog_item_id: string | null }[],
): Promise<InvoiceLineInput[]> {
  const stored = new Set(existing.map((line) => line.catalog_item_id));
  const lines: (ClientLine & { item: CreateInvoiceItemDto })[] = items.map(
    (item) => ({
      item,
      catalog_item_id: item.catalogItemId,
      unit_price: item.unitPrice,
      price_source: stored.has(item.catalogItemId ?? null)
        ? null
        : item.priceSource,
    }),
  );
  const priced = await repriceLines(db, tenantId, context, lines);
  return priced.map(({ item, reason, ...line }) =>
    stored.has(item.catalogItemId ?? null)
      ? item
      : {
          ...item,
          unitPrice: line.unit_price,
          lineDiscountType: line.line_discount_type,
          lineDiscountValue: line.line_discount_value,
          priceReason: reason,
        },
  );
}
