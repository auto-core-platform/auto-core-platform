import {
  repriceLines,
  type ClientLine,
} from '../../parts-pricing/reprice-lines.js';
import type {
  PricingContext,
  PricingDb,
} from '../../parts-pricing/parts-pricing.load.js';
import type { CreateInvoiceItemDto } from '../dto/create-invoice.dto.js';
import {
  takeStoredLines,
  type ExistingDraftItemDiscountSource,
  type InvoiceLineInput,
} from './invoice-line-items.helpers.js';

/**
 * AUT-4354: a new part line of a draft is priced by the server unless it is manual. Lines the draft already has are
 * matched one to one and keep their price and reason.
 */
export async function repriceDraftItems(
  db: PricingDb,
  tenantId: string,
  context: PricingContext,
  items: readonly CreateInvoiceItemDto[],
  existing: readonly ExistingDraftItemDiscountSource[],
): Promise<InvoiceLineInput[]> {
  const storedLines = takeStoredLines(items, [...existing]);
  const lines: (ClientLine & { item: InvoiceLineInput })[] = items.map(
    (item, index) => {
      const storedLine = storedLines[index];
      return {
        item: { ...item, storedLine },
        catalog_item_id: item.catalogItemId,
        unit_price: item.unitPrice,
        price_source: storedLine ? null : item.priceSource,
        // AUT-3341: a line that keeps its own price also keeps the discount it was sent with.
        line_discount_type: item.lineDiscountType,
        line_discount_value: item.lineDiscountValue,
      };
    },
  );
  const priced = await repriceLines(db, tenantId, context, lines);
  return priced.map(({ item, reason, ...line }) =>
    item.storedLine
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
