import type { ImportUndoRowPreviewDto } from './dto/undo-import-preview-response.dto.js';
import type { UndoPricePlanItem } from './import-undo-plan.js';
import { UNDO_BLOCKED_REASONS } from './import-undo.types.js';
import { isOfferOnlyHistory } from './supplier-price-list-main-supplier.js';

type CatalogItemPrices = {
  sku?: string | null;
  name?: string | null;
  cost_price?: unknown;
  retail_price?: unknown;
};

function toPrice(value: unknown): number | null {
  return value == null ? null : Number(value);
}

function priceStatus(
  item: UndoPricePlanItem,
): ImportUndoRowPreviewDto['status'] {
  if (item.action) {
    return 'ELIGIBLE';
  }
  return item.reason === UNDO_BLOCKED_REASONS.MODIFIED_SINCE_IMPORT
    ? 'CONFLICT'
    : 'BLOCKED';
}

/** One preview line of a price-list undo: the article with its prices now and afterwards. */
export function buildPriceRowPreview(
  item: UndoPricePlanItem,
  rowNumber: number,
): ImportUndoRowPreviewDto {
  const article = (item.entity ?? {}) as CatalogItemPrices;
  const { history, created } = item;
  const currentRetail = toPrice(article.retail_price ?? history.new_retail);
  const current = {
    currentCost: toPrice(article.cost_price ?? history.new_cost),
    currentRetail,
  };
  return {
    rowNumber,
    entityType: 'CATALOG_ITEM',
    entityId: item.key,
    action: created ? 'CREATE' : 'UPDATE',
    status: priceStatus(item),
    reason: item.reason,
    displayName:
      [article.sku, article.name].filter(Boolean).join(' - ') || undefined,
    priceChange: isOfferOnlyHistory(history)
      ? {
          ...current,
          previousCost: current.currentCost,
          previousRetail: currentRetail,
          offerOnly: true,
        }
      : {
          ...current,
          previousCost: created ? null : toPrice(history.old_cost),
          previousRetail: created
            ? null
            : (toPrice(history.old_retail) ?? currentRetail),
        },
  };
}
