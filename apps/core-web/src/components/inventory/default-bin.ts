import type { StorageLocation } from '@/api/locations'

export type DefaultBinRow = { warehouse_root_id: string | null; location_id: string }

type LocationNode = Pick<StorageLocation, 'id' | 'parent_id'>

const MAX_DEPTH = 16

/** Warehouse root of a location: the topmost ancestor in the site's location list. */
function warehouseRootOf(locationId: string, locations: readonly LocationNode[]): string | null {
  const byId = new Map(locations.map((location) => [location.id, location]))
  let current = byId.get(locationId)
  if (!current) return null
  for (let depth = 0; current.parent_id && depth < MAX_DEPTH; depth += 1) {
    const parent = byId.get(current.parent_id)
    if (!parent) break
    current = parent
  }
  return current.id
}

/** Backend rule (`pickDefaultLocationId`): the default of the source bin's warehouse first, then the site-wide one. */
export function presetTargetBin(
  defaults: readonly DefaultBinRow[] | undefined,
  fromId: string,
  locations: readonly LocationNode[],
): string {
  const rows = defaults ?? []
  const root = fromId ? warehouseRootOf(fromId, locations) : null
  const forRoot = root ? rows.find((row) => row.warehouse_root_id === root) : undefined
  const siteWide = rows.find((row) => row.warehouse_root_id === null)
  // Like the backend (`inScope`): a site-wide default only counts when its bin lies in the source warehouse.
  const siteWideInScope = siteWide && (!root || warehouseRootOf(siteWide.location_id, locations) === root) ? siteWide : undefined
  const id = (forRoot ?? siteWideInScope)?.location_id ?? ''
  return id && id !== fromId && locations.some((location) => location.id === id) ? id : ''
}

/** Einbuchen has no source bin: the site-wide default, else a single unambiguous warehouse default. */
export function presetReceiveBin(defaults: readonly DefaultBinRow[] | undefined, locations: readonly LocationNode[]): string {
  const rows = defaults ?? []
  const siteWide = rows.find((row) => row.warehouse_root_id === null)
  const chosen = siteWide ?? (rows.length === 1 ? rows[0] : undefined)
  const id = chosen?.location_id ?? ''
  return id && locations.some((location) => location.id === id) ? id : ''
}

export function isDefaultBin(defaults: readonly DefaultBinRow[] | undefined, locationId: string): boolean {
  return Boolean(locationId) && (defaults ?? []).some((row) => row.location_id === locationId)
}
