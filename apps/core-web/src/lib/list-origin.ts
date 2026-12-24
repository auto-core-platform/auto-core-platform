/** The list a detail page was opened from, carried in `location.state` so that deep links keep the default (AUT-2769). */
export type ListOrigin = {
  path: string
  /** Query string of the list (filter, search, sort, page), with its leading `?`, or empty. */
  search: string
  /** Record ids in the order the list showed them. */
  ids: string[]
}

export function listOriginState(origin: ListOrigin): { listOrigin: ListOrigin } {
  return { listOrigin: origin }
}

function isListOrigin(value: unknown, path: string): value is ListOrigin {
  const origin = value as Partial<ListOrigin> | null | undefined
  return origin?.path === path && typeof origin.search === 'string' && Array.isArray(origin.ids)
}

/** The origin in `state`, if it is the list at `path`; anything else is treated as a direct visit. */
export function readListOrigin(state: unknown, path: string): ListOrigin | undefined {
  const origin = (state as { listOrigin?: unknown } | null | undefined)?.listOrigin
  return isListOrigin(origin, path) ? origin : undefined
}

/** The record listed after `currentId`, or undefined at the end of the loaded list. */
export function nextListId(origin: ListOrigin, currentId: string): string | undefined {
  const index = origin.ids.indexOf(currentId)
  return index < 0 ? undefined : origin.ids[index + 1]
}
