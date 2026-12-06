import { pickDefaultLocationId } from '../../../inventory/default-location.resolver.js';

const MAX_HIERARCHY_DEPTH = 8;

/** A storage location of the site, as the default-bin pick needs it. */
export type BinLocation = {
  id: string;
  parent_id: string | null;
  code: string;
  name: string;
};

/** One stored default bin of an article. */
export type DefaultBinRow = {
  catalog_item_id: string;
  warehouse_root_id: string | null;
  location_id: string;
};

/** Top-most ancestor of a location (the warehouse root it belongs to), walked in memory. */
function rootOf(
  id: string,
  byId: ReadonlyMap<string, BinLocation>,
): string | null {
  let current = byId.get(id);
  if (!current) return null;
  for (
    let depth = 0;
    current.parent_id && depth < MAX_HIERARCHY_DEPTH;
    depth += 1
  ) {
    const parent = byId.get(current.parent_id);
    if (!parent) break;
    current = parent;
  }
  return current.id;
}

/**
 * The default bin of each article in the request's warehouse, else the site-wide one (ADR-0044 section 6), from
 * rows and locations that were each loaded once: no query per article.
 */
export function pickDefaultBins(
  rows: readonly DefaultBinRow[],
  locations: readonly BinLocation[],
  warehouseRootId: string | null,
): Map<string, { code: string; name: string }> {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const roots = new Map<string, string | null>(
    rows.map((row) => [row.location_id, rootOf(row.location_id, byId)]),
  );
  const perItem = new Map<string, DefaultBinRow[]>();
  for (const row of rows) {
    perItem.set(row.catalog_item_id, [
      ...(perItem.get(row.catalog_item_id) ?? []),
      row,
    ]);
  }
  const result = new Map<string, { code: string; name: string }>();
  for (const [itemId, itemRows] of perItem) {
    const picked = pickDefaultLocationId(itemRows, warehouseRootId, roots);
    const bin = picked ? byId.get(picked) : undefined;
    if (bin) {
      result.set(itemId, { code: bin.code, name: bin.name });
    }
  }
  return result;
}
