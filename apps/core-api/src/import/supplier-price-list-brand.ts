/**
 * The brand of a price list row (AUT-4668). The brand belongs to the key of a supplier or part
 * number: brand A's 1001 and brand B's 1001 are two parts. An EAN is unique across brands.
 */
import { CATALOG_ITEM_SKU_MAX_LENGTH } from '../inventory/dto/inventory-item-text.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { readableEan } from './supplier-price-list-ean.js';
import type {
  SupplierPriceListCatalogItem,
  SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import type {
  ImportRowIssue,
  NormalizedSupplierPriceListRow,
} from './import.types.js';

export type RowBrand = {
  /** The brand as the file or the choice for the whole file names it; null when neither does. */
  name: string | null;
  /** Null when there is no brand or the tenant does not know the name. */
  id: number | null;
};

export type MatchMethod = 'EAN' | 'VENDOR_ARTICLE_NO' | 'SKU';

export type SupplierRowMatch =
  | { kind: 'match'; item: SupplierPriceListCatalogItem; method: MatchMethod }
  | { kind: 'none'; takenBy: SupplierPriceListCatalogItem | null }
  | { kind: 'error'; issue: ImportRowIssue };

function brandName(
  context: SupplierPriceListMatchContext,
  brandId: number,
): string {
  for (const brand of context.brandByName?.values() ?? []) {
    if (brand.id === brandId) return brand.name;
  }
  return String(brandId);
}

export function resolveRowBrand(
  row: NormalizedSupplierPriceListRow,
  context: SupplierPriceListMatchContext,
): RowBrand {
  const name = row.brand?.trim();
  if (name) {
    const id = context.brandByName?.get(name.toLowerCase())?.id ?? null;
    return { name, id };
  }
  const chosen = context.fileBrandId ?? null;
  return chosen === null
    ? { name: null, id: null }
    : { name: brandName(context, chosen), id: chosen };
}

/**
 * The earlier row this one duplicates. Two rows share a number only when both name a brand and the
 * brands differ; a row without a brand could mean any of them.
 */
export function claimFileNumber(
  brand: RowBrand,
  articleNo: string,
  seen: Map<string, number>,
  rowNo: number,
): number | undefined {
  // The catalog holds part numbers without regard to case, so another spelling is the same number.
  const number = articleNo.toUpperCase();
  const anyKey = JSON.stringify([number]);
  const unbrandedKey = JSON.stringify(['', number]);
  const ownKey =
    brand.name === null
      ? unbrandedKey
      : JSON.stringify([brand.id ?? brand.name.toLowerCase(), number]);
  const priorRow =
    brand.name === null
      ? seen.get(anyKey)
      : (seen.get(ownKey) ?? seen.get(unbrandedKey));
  if (priorRow !== undefined && priorRow !== rowNo) return priorRow;
  seen.set(ownKey, rowNo);
  seen.set(anyKey, rowNo);
  return undefined;
}

/** The earlier row that already writes to this part under the same number, however it is spelled. */
export function claimFilePart(
  item: SupplierPriceListCatalogItem,
  articleNo: string,
  seen: Map<string, number>,
  rowNo: number,
): number | undefined {
  const key = JSON.stringify(['part', item.id, articleNo.toUpperCase()]);
  const priorRow = seen.get(key);
  if (priorRow !== undefined && priorRow !== rowNo) return priorRow;
  seen.set(key, rowNo);
  return undefined;
}

export function duplicateInFileIssue(priorRow: number): ImportRowIssue {
  return {
    code: IMPORT_ERROR_CODES.DUPLICATE_ARTICLE_NO_IN_FILE,
    message: `Doppelte Artikelnummer in Datei (zuerst in Zeile ${priorRow})`,
    field: 'supplier_article_no',
  };
}

/** A part without a brand takes only a brand the tenant knows; a person could confirm no other. */
export function unknownBrandPartIssue(
  item: SupplierPriceListCatalogItem | null,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): ImportRowIssue | null {
  if (!item || item.brand_id != null || !context.brandByName) return null;
  if (brand.name === null || brand.id !== null) return null;
  return {
    code: IMPORT_ERROR_CODES.PART_BRAND_UNKNOWN,
    message: `Teil ohne Marke und Marke '${brand.name}' unbekannt; Marke anlegen oder korrigieren`,
    field: 'brand',
    params: { brand: brand.name },
  };
}

export function missingBrandIssue(
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): ImportRowIssue | null {
  if (brand.name !== null || context.requireBrand !== true) return null;
  return {
    code: IMPORT_ERROR_CODES.ROW_BRAND_MISSING,
    message: 'Marke fehlt; der Lieferant liefert mehrere Marken',
    field: 'brand',
  };
}

/** The part's brand, counting a brand an earlier row of this file confirms for it. */
function brandOf(
  item: SupplierPriceListCatalogItem,
  context: SupplierPriceListMatchContext,
): number | null {
  return item.brand_id ?? context.claimedBrandByItemId?.get(item.id) ?? null;
}

function otherBrandIssue(
  brandId: number,
  context: SupplierPriceListMatchContext,
): ImportRowIssue {
  const brand = brandName(context, brandId);
  return {
    code: IMPORT_ERROR_CODES.PART_OTHER_BRAND,
    message: `Teil gehört zu Marke ${brand}`,
    field: 'brand',
    params: { brand },
  };
}

/** Never picks one of several parts: the row lists their numbers instead. */
function ambiguousIssue(items: SupplierPriceListCatalogItem[]): ImportRowIssue {
  const parts = items.map((item) => item.sku).join(', ');
  return {
    code: IMPORT_ERROR_CODES.ARTICLE_NO_AMBIGUOUS,
    message: `Artikelnummer passt zu mehreren Teilen: ${parts}`,
    field: 'supplier_article_no',
    params: { parts },
  };
}

function matchByEan(
  row: NormalizedSupplierPriceListRow,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): SupplierRowMatch | null {
  const ean = row.ean?.trim();
  const item = ean ? context.catalogItemByEan.get(ean) : undefined;
  if (!item) return null;
  const itemBrand = brandOf(item, context);
  if (brand.name !== null && itemBrand !== null && itemBrand !== brand.id) {
    return { kind: 'error', issue: otherBrandIssue(itemBrand, context) };
  }
  return { kind: 'match', item, method: 'EAN' };
}

/** Upper-case letters and digits of the brand name, in front of an own number another brand holds. */
function prefixedSku(
  brandId: number,
  articleNo: string,
  context: SupplierPriceListMatchContext,
): string {
  const prefix =
    brandName(context, brandId)
      .normalize('NFKD')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || `B${brandId}`;
  const room = Math.max(1, CATALOG_ITEM_SKU_MAX_LENGTH - articleNo.length - 1);
  return `${prefix.slice(0, room)}-${articleNo}`;
}

function skuItem(
  context: SupplierPriceListMatchContext,
  sku: string,
): SupplierPriceListCatalogItem | undefined {
  return (
    context.catalogItemBySku.get(sku) ??
    context.catalogItemBySku.get(sku.toUpperCase())
  );
}

type Candidate = { item: SupplierPriceListCatalogItem; method: MatchMethod };

function candidates(
  articleNo: string,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): { linked: Candidate[]; own: Candidate[] } {
  const linked = (
    context.catalogItemsByVendorArticleNo.get(articleNo.toUpperCase()) ?? []
  ).map((item) => ({ item, method: 'VENDOR_ARTICLE_NO' as const }));
  const skus = [
    articleNo,
    ...(brand.id === null ? [] : [prefixedSku(brand.id, articleNo, context)]),
  ];
  const own = skus.flatMap((sku) => {
    const item = skuItem(context, sku);
    return item ? [{ item, method: 'SKU' as const }] : [];
  });
  return { linked, own };
}

function distinctItems(list: Candidate[]): SupplierPriceListCatalogItem[] {
  return [...new Map(list.map((c) => [c.item.id, c.item])).values()];
}

/** A list without a brand takes the number's one part, never one of several. */
function matchUnbrandedRow(
  linked: Candidate[],
  own: Candidate[],
): SupplierRowMatch {
  const parts = distinctItems(linked);
  if (parts.length > 1) {
    return { kind: 'error', issue: ambiguousIssue(parts) };
  }
  const first = linked[0] ?? own[0];
  return first ? { kind: 'match', ...first } : { kind: 'none', takenBy: null };
}

/** The row's part among those of one brand (null: parts without a brand). */
function matchAmong(
  { linked, own }: { linked: Candidate[]; own: Candidate[] },
  brandId: number | null,
  context: SupplierPriceListMatchContext,
): SupplierRowMatch | null {
  const ofBrand = (c: Candidate) => brandOf(c.item, context) === brandId;
  const sameLinked = linked.filter(ofBrand);
  const parts = distinctItems(sameLinked);
  if (parts.length > 1) {
    return { kind: 'error', issue: ambiguousIssue(parts) };
  }
  const found = sameLinked[0] ?? own.find(ofBrand);
  return found ? { kind: 'match', ...found } : null;
}

function matchByNumber(
  articleNo: string,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): SupplierRowMatch {
  const found = candidates(articleNo, brand, context);
  if (brand.name === null) {
    return matchUnbrandedRow(found.linked, found.own);
  }
  return (
    (brand.id === null ? null : matchAmong(found, brand.id, context)) ??
    matchAmong(found, null, context) ?? {
      kind: 'none',
      takenBy: (found.linked[0] ?? found.own[0])?.item ?? null,
    }
  );
}

/** Match order: (1) EAN, (2) supplier article number, (3) own part number. */
export function matchSupplierRow(
  row: NormalizedSupplierPriceListRow,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): SupplierRowMatch {
  return (
    matchByEan(row, brand, context) ??
    matchByNumber(row.supplier_article_no.trim(), brand, context)
  );
}

/**
 * An EAN is unique across brands, also between two parts this file creates: the error when an
 * earlier row already plans a part of another brand with the row's EAN.
 */
function plannedEanIssue(
  ean: string | null,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): ImportRowIssue | null {
  const planned = ean ? context.plannedEanBrands?.get(ean) : undefined;
  if (!planned?.name || brand.name === null) return null;
  if (planned.id !== null && planned.id === brand.id) return null;
  if (planned.name.toLowerCase() === brand.name.toLowerCase()) return null;
  return {
    code: IMPORT_ERROR_CODES.PART_OTHER_BRAND,
    message: `Teil gehört zu Marke ${planned.name}`,
    field: 'brand',
    params: { brand: planned.name },
  };
}

/**
 * Own number of a new part. A number only another brand holds is not this row's part; without
 * permission to create, or without a known brand, the row says whose part it is.
 */
export function newPartSku(
  row: NormalizedSupplierPriceListRow,
  brand: RowBrand,
  takenBy: SupplierPriceListCatalogItem | null,
  context: SupplierPriceListMatchContext,
  create: boolean,
): { sku: string | null } | { issue: ImportRowIssue } {
  const takenBrand = takenBy ? brandOf(takenBy, context) : null;
  if (takenBrand !== null && (!create || brand.id === null)) {
    return { issue: otherBrandIssue(takenBrand, context) };
  }
  if (!create) return { sku: null };
  const ean = readableEan(row.ean);
  const sharedEan = plannedEanIssue(ean, brand, context);
  if (sharedEan) return { issue: sharedEan };
  const articleNo = row.supplier_article_no.trim();
  const taken = (sku: string) =>
    skuItem(context, sku) !== undefined ||
    context.plannedSkus?.has(sku.toUpperCase()) === true;
  let sku = articleNo;
  if (taken(sku) && brand.id !== null) {
    sku = prefixedSku(brand.id, articleNo, context);
  }
  if (taken(sku)) {
    return {
      issue: {
        code: IMPORT_ERROR_CODES.PART_NUMBER_TAKEN,
        message: `Teilenummer ${sku} ist bereits vergeben`,
        field: 'supplier_article_no',
        params: { sku },
      },
    };
  }
  context.plannedSkus?.add(sku.toUpperCase());
  // A part without a brand says nothing about whose EAN it is.
  if (ean && brand.name !== null && !context.plannedEanBrands?.has(ean)) {
    context.plannedEanBrands?.set(ean, brand);
  }
  return { sku };
}
