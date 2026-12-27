import type { Prisma } from '@prisma/client';
import { roundUnitPriceNumber } from '../common/utils/unit-price.js';

export type VendorArticleValues = {
  catalog_item_id: string;
  last_cost: number | null;
  last_rrp: number | null;
};

/** What one price-list line did to the supplier's article, so an undo can take it back. */
export type VendorArticleSnapshot = {
  /** The article the line wrote to. */
  item_id: string;
  vendor_id: string;
  vendor_article_no: string;
  /** Null when the import created the mapping. */
  previous: VendorArticleValues | null;
  written_cost: number;
};

type StoredVendorArticle = {
  catalog_item_id: string;
  vendor_article_no: string;
  last_cost: unknown;
  last_rrp: unknown;
};

const toNumber = (value: unknown): number | null =>
  value == null ? null : Number(value);

export function vendorArticleSnapshot(params: {
  itemId: string;
  vendorId: string;
  articleNo: string;
  existing: StoredVendorArticle | null | undefined;
  writtenCost: number;
}): VendorArticleSnapshot {
  const { existing } = params;
  return {
    item_id: params.itemId,
    vendor_id: params.vendorId,
    vendor_article_no: existing?.vendor_article_no ?? params.articleNo,
    previous: existing
      ? {
          catalog_item_id: existing.catalog_item_id,
          last_cost: toNumber(existing.last_cost),
          last_rrp: toNumber(existing.last_rrp),
        }
      : null,
    // The column keeps four decimals; the undo compares against the stored value.
    written_cost: roundUnitPriceNumber(params.writtenCost),
  };
}

/** Kept on one staged row per written chunk, so the apply stays at one write per chunk. */
export function vendorArticleSnapshotsJson(
  snapshots: VendorArticleSnapshot[],
): Prisma.InputJsonObject {
  return { vendor_articles: snapshots };
}

export function readVendorArticleSnapshots(
  json: unknown,
): VendorArticleSnapshot[] {
  const stored = json as { vendor_articles?: VendorArticleSnapshot[] } | null;
  return stored?.vendor_articles ?? [];
}
