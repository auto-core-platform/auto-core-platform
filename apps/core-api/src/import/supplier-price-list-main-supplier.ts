import { ImportRowAction } from '@prisma/client';
import type {
  SupplierPriceListCatalogItem,
  SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import { rrpPrices } from './supplier-price-list-rrp.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
  NormalizedSupplierPriceListRow,
  SupplierPriceListPreviewRow,
} from './import.types.js';
import { roundUnitPriceNumber } from '../common/utils/unit-price.js';

/**
 * A part has one main supplier: the supplier of its make (`Vendor.supportedBrands`). Only that
 * supplier's price list changes the part's cost and retail price. A part whose make no active
 * supplier carries has no main supplier, so every list may set its price.
 */
export const PART_SCOPE = 'PART';
export const SUPPLIER_ONLY_SCOPE = 'SUPPLIER_ONLY';

export type SupplierOffer = {
  catalog_item_id: string;
  last_cost: number | null;
  last_rrp: number | null;
};

const PRICE_EPSILON = 0.00005;

export function isSupplierOnly(payload: Record<string, unknown>): boolean {
  return payload.price_scope === SUPPLIER_ONLY_SCOPE;
}

/** A price history row without any price: the job changed only the supplier's article. */
export function isOfferOnlyHistory(history: {
  old_cost: unknown;
  new_cost: unknown;
  old_retail: unknown;
  new_retail: unknown;
}): boolean {
  return (
    history.old_cost == null &&
    history.new_cost == null &&
    history.old_retail == null &&
    history.new_retail == null
  );
}

/** Makes another supplier carries and the importing supplier does not. */
export function brandsOfOtherSuppliers(
  brands: Array<{ id: number; vendors: Array<{ id: string }> }>,
  vendorId: string,
): Set<number> {
  return new Set(
    brands
      .filter(
        ({ vendors }) =>
          vendors.length > 0 &&
          vendors.every((vendor) => vendor.id !== vendorId),
      )
      .map((brand) => brand.id),
  );
}

export function setsPartPrice(
  context: SupplierPriceListMatchContext,
  brandId: number | null | undefined,
  options: ImportJobOptions | undefined,
): boolean {
  if (options?.use_as_part_price === true || brandId == null) {
    return true;
  }
  return context.otherSupplierBrandIds?.has(brandId) !== true;
}

function toNumber(value: unknown): number | null {
  return value == null ? null : Number(value);
}

function offerKey(articleNo: string, catalogItemId: string): string {
  return JSON.stringify([articleNo.trim().toUpperCase(), catalogItemId]);
}

export function indexSupplierOffers(
  articles: Array<{
    vendor_article_no: string;
    catalog_item_id: string;
    last_cost: unknown;
    last_rrp: unknown;
  }>,
): Map<string, SupplierOffer> {
  const offers = new Map<string, SupplierOffer>();
  for (const article of articles) {
    const offer = {
      catalog_item_id: article.catalog_item_id,
      last_cost: toNumber(article.last_cost),
      last_rrp: toNumber(article.last_rrp),
    };
    offers.set(
      offerKey(article.vendor_article_no, article.catalog_item_id),
      offer,
    );
  }
  return offers;
}

export function samePrice(a: number | null, b: number | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return Math.abs(a - b) < PRICE_EPSILON;
}

function offerUnchanged(
  offer: SupplierOffer | undefined,
  next: SupplierOffer,
): boolean {
  return (
    offer !== undefined &&
    offer.catalog_item_id === next.catalog_item_id &&
    samePrice(offer.last_cost, next.last_cost) &&
    samePrice(offer.last_rrp, next.last_rrp)
  );
}

/**
 * Plans a row of a supplier that is not the part's main supplier. The part keeps its prices, so
 * neither the price jump nor the loss check applies.
 */
export function planSupplierOfferRow(
  match: {
    rowNo: number;
    row: NormalizedSupplierPriceListRow;
    item: SupplierPriceListCatalogItem;
    matchMethod: 'EAN' | 'VENDOR_ARTICLE_NO' | 'SKU' | null;
  },
  context: SupplierPriceListMatchContext,
  warnings: ImportRowIssue[],
  options?: ImportJobOptions,
): DryRunRowResult {
  const { row, item } = match;
  const articleNo = row.supplier_article_no.trim();
  const cost = roundUnitPriceNumber(row.cost_price);
  const offers = context.offerByVendorArticleNo;
  const rrp = rrpPrices(row.rrp, item.revenue_group_id, context, options);
  const unchanged = offerUnchanged(offers?.get(offerKey(articleNo, item.id)), {
    catalog_item_id: item.id,
    last_cost: cost,
    last_rrp: rrp.gross,
  });
  const normalized: SupplierPriceListPreviewRow = {
    supplier_article_no: row.supplier_article_no,
    ean: row.ean,
    description: row.description,
    brand: row.brand,
    brand_id: item.brand_id ?? null,
    cost_price: cost,
    retail_price: item.retail_price,
    rrp: rrp.gross,
    unit: row.unit,
    old_cost_price: item.cost_price,
    old_retail_price: item.retail_price,
    cost_change_percent: null,
    retail_change_percent: null,
    price_jump_flagged: false,
    price_scope: SUPPLIER_ONLY_SCOPE,
    match_method: match.matchMethod,
    price_check: null,
  };
  return {
    row_no: match.rowNo,
    external_id: row.supplier_article_no,
    action: unchanged ? ImportRowAction.SKIP : ImportRowAction.UPDATE,
    entity_id: item.id,
    errors: [],
    warnings,
    normalized,
  };
}
