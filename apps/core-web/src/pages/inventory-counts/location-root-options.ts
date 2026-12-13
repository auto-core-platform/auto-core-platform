import type { StorageLocation } from '@/api/locations'

export type LocationRootOption = {
  id: string
  code: string
  name: string
  depth: number
  /** Positions with stock in this location and everything below it; null when the API sent no counts. */
  positions: number | null
  /** Nothing countable here: a count would start with 0 positions. */
  empty: boolean
}

const byCode = (a: StorageLocation, b: StorageLocation) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' })

function subtreePositions(location: StorageLocation, childrenOf: Map<string, StorageLocation[]>): number | null {
  const own = location._count?.countableStocks
  let total = own ?? null
  for (const child of childrenOf.get(location.id) ?? []) {
    const sub = subtreePositions(child, childrenOf)
    if (sub !== null) total = (total ?? 0) + sub
  }
  return total
}

/**
 * Locations as a depth-first tree list (warehouse → shelf → bin), siblings sorted by code. `accept` limits what is
 * offered (e.g. warehouses only); `query` keeps matches plus the ancestors that give them context.
 */
export function buildLocationRootOptions(
  locations: readonly StorageLocation[],
  accept: (location: StorageLocation) => boolean,
  query = '',
): LocationRootOption[] {
  const ids = new Set(locations.map((location) => location.id))
  const childrenOf = new Map<string, StorageLocation[]>()
  for (const location of locations) {
    const parent = location.parent_id && ids.has(location.parent_id) ? location.parent_id : ''
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), location])
  }
  for (const list of childrenOf.values()) list.sort(byCode)

  const needle = query.trim().toLowerCase()
  const matches = (location: StorageLocation) =>
    accept(location) && (!needle || `${location.code} ${location.name}`.toLowerCase().includes(needle))
  const keeps = (location: StorageLocation): boolean =>
    matches(location) || (!!needle && (childrenOf.get(location.id) ?? []).some(keeps))

  const out: LocationRootOption[] = []
  const walk = (location: StorageLocation, depth: number) => {
    if (!keeps(location)) return
    if (accept(location)) {
      const positions = subtreePositions(location, childrenOf)
      out.push({ id: location.id, code: location.code, name: location.name, depth, positions, empty: positions === 0 })
    }
    for (const child of childrenOf.get(location.id) ?? []) walk(child, accept(location) ? depth + 1 : depth)
  }
  for (const root of childrenOf.get('') ?? []) walk(root, 0)
  return out
}
