export type MoveDirection = 'up' | 'down'

/** The ids with `id` one place higher or lower; null where it is already at that end. */
export function movedIds(ids: string[], id: string, direction: MoveDirection): string[] | null {
  const from = ids.indexOf(id)
  const to = from + (direction === 'up' ? -1 : 1)
  if (from < 0 || to < 0 || to >= ids.length) return null
  const next = [...ids]
  next[from] = ids[to]
  next[to] = id
  return next
}
