export type ComboPart = { id: string; sku: string; name: string }

/** Arrow-key step through the result list, wrapping at both ends; -1 means nothing highlighted. */
export function nextActiveIndex(current: number, key: 'ArrowDown' | 'ArrowUp', count: number): number {
  if (count <= 0) return -1
  if (key === 'ArrowDown') return current < 0 || current >= count - 1 ? 0 : current + 1
  return current <= 0 ? count - 1 : current - 1
}

/**
 * Part that Enter takes over: the highlighted result, else the only result,
 * else the one whose part number equals the typed (scanned) text.
 */
export function resolveEnterPick<T extends ComboPart>(results: T[], activeIndex: number, query: string): T | undefined {
  const active = results[activeIndex]
  if (active) return active
  if (results.length === 1) return results[0]
  const needle = query.trim().toLowerCase()
  if (!needle) return undefined
  const exact = results.filter((item) => item.sku.toLowerCase() === needle)
  return exact.length === 1 ? exact[0] : undefined
}

export function transferQtyInputId(catalogItemId: string): string {
  return `transfer-qty-${catalogItemId}`
}
