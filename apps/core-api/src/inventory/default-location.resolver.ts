/** One stored default bin of an article for one site. `warehouse_root_id` null means site-wide. */
export interface DefaultLocationRow {
  warehouse_root_id: string | null;
  location_id: string;
}

/**
 * Pure lookup (ADR-0044 section 6): the default of the requested warehouse root first, then the site-wide default.
 * A default whose bin lies outside the requested warehouse root is ignored. Without a warehouse root only the
 * site-wide default counts.
 *
 * @param rootOfLocation warehouse root of every bin the rows point at (null when it has none)
 */
export function pickDefaultLocationId(
  rows: readonly DefaultLocationRow[],
  requestedWarehouseRootId: string | null,
  rootOfLocation: ReadonlyMap<string, string | null>,
): string | null {
  const inScope = (row: DefaultLocationRow): boolean =>
    requestedWarehouseRootId === null ||
    rootOfLocation.get(row.location_id) === requestedWarehouseRootId;

  if (requestedWarehouseRootId !== null) {
    const forRoot = rows.find(
      (row) =>
        row.warehouse_root_id === requestedWarehouseRootId && inScope(row),
    );
    if (forRoot) return forRoot.location_id;
  }
  const siteWide = rows.find(
    (row) => row.warehouse_root_id === null && inScope(row),
  );
  return siteWide?.location_id ?? null;
}
