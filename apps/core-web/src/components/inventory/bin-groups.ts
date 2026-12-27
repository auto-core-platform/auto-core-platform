import type { StorageLocation } from '@/api/locations'

type BinOption = { id: string; code: string; name: string }
type BinGroup = { key: string; label: string; bins: BinOption[] }

function warehouseOf(bin: StorageLocation, byId: Map<string, StorageLocation>): StorageLocation | null {
  const seen = new Set<string>()
  let current: StorageLocation | undefined = bin
  while (current && !seen.has(current.id)) {
    if (current.type === 'warehouse') return current
    seen.add(current.id)
    current = current.parent_id ? byId.get(current.parent_id) : undefined
  }
  return null
}

/** Bins grouped by their warehouse (walking up the parent chain), sorted by warehouse and bin code. */
export function groupBinsByWarehouse(locations: StorageLocation[], ungroupedLabel: string): BinGroup[] {
  const byId = new Map(locations.map((location) => [location.id, location]))
  const groups = new Map<string, BinGroup>()
  for (const bin of locations) {
    if (bin.type !== 'bin') continue
    const warehouse = warehouseOf(bin, byId)
    const key = warehouse?.id ?? ''
    const label = warehouse ? `${warehouse.code} — ${warehouse.name}` : ungroupedLabel
    const group = groups.get(key) ?? { key, label, bins: [] }
    group.bins.push({ id: bin.id, code: bin.code, name: bin.name })
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, bins: group.bins.sort((a, b) => a.code.localeCompare(b.code)) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** Case-insensitive match on code or name; an empty query matches everything. */
export function filterBinGroups(groups: BinGroup[], query: string): BinGroup[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return groups
  return groups
    .map((group) => ({
      ...group,
      bins: group.bins.filter((bin) => bin.code.toLowerCase().includes(needle) || bin.name.toLowerCase().includes(needle)),
    }))
    .filter((group) => group.bins.length > 0)
}

/** The one bin whose code is exactly the typed or scanned text; none when two warehouses share it. */
export function findBinByCode(groups: BinGroup[], query: string): BinOption | undefined {
  const needle = query.trim().toLowerCase()
  const matches = groups.flatMap((group) => group.bins).filter((bin) => bin.code.toLowerCase() === needle)
  return matches.length === 1 ? matches[0] : undefined
}
