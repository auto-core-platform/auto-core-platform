export type ListScrollAnchor = { rowId: string; offset: number }
/** Page and table scroll of a list, plus the row last used there, for the way back from a detail page. */
export type ListReturnPosition = { windowY: number; boxTop: number; rowId?: string }

const MAX_ANCHORS = 50
const anchors = new Map<string, ListScrollAnchor>()
const rowSizes = new Map<string, Map<string, number>>()
const returnPositions = new Map<string, ListReturnPosition>()

function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key)
  map.set(key, value)
  // shortcut: oldest-first eviction, no persistence across reloads; upgrade if lists must survive a page reload.
  if (map.size > MAX_ANCHORS) map.delete(map.keys().next().value as string)
}

/** Measured row heights of an infinite list: without them the rows above the anchor count with the estimate. */
export function rememberListRowSizes(listKey: string, items: ReadonlyArray<{ key: unknown; size: number }>) {
  if (items.length === 0) return
  const sizes = rowSizes.get(listKey) ?? new Map<string, number>()
  for (const item of items) sizes.set(String(item.key), item.size)
  remember(rowSizes, listKey, sizes)
}

export function readListRowSize(listKey: string, rowKey: string): number | undefined {
  return rowSizes.get(listKey)?.get(rowKey)
}

export function rememberListReturnPosition(pageKey: string, position: ListReturnPosition) {
  remember(returnPositions, pageKey, position)
}

export function readListReturnPosition(pageKey: string): ListReturnPosition | undefined {
  return returnPositions.get(pageKey)
}

/** Where an infinite list was scrolled to: the record at the top edge plus the pixels past its start (ADR-0035 §7). */
export function rememberListScrollAnchor(listKey: string, anchor: ListScrollAnchor) {
  remember(anchors, listKey, anchor)
}

export function readListScrollAnchor(listKey: string): ListScrollAnchor | undefined {
  return anchors.get(listKey)
}

/** A tenant, site or session change discards saved positions together with the cached rows. */
export function clearListScrollAnchors() {
  anchors.clear()
  rowSizes.clear()
  returnPositions.clear()
}
