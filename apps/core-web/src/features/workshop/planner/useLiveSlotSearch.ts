import * as React from 'react'
import type { FreeSlotSearch } from '@/api/workshop-free-slots'

export const SLOT_SEARCH_DEBOUNCE_MS = 400

/** `null` stands for inputs that cannot be searched (invalid duration). */
type Wanted = FreeSlotSearch | null

/**
 * Keeps a submitted free slot search in step with the inputs: after a short pause a change searches again,
 * and `stale` is true as long as the shown search differs from the inputs. `paused` (a half typed date)
 * holds the old search back as stale without searching; an invalid duration is reported all the same.
 * `initial` is a search that was submitted before (restored from the URL).
 */
export function useLiveSlotSearch(wanted: Wanted, paused: boolean, initial: () => { search: Wanted } | null) {
  const [applied, setApplied] = React.useState(initial)
  const wantedKey = JSON.stringify(wanted)
  const held = paused && wanted !== null
  const stale = applied !== null && (held || JSON.stringify(applied.search) !== wantedKey)

  React.useEffect(() => {
    if (!stale || held) return
    const timeout = setTimeout(
      () => setApplied({ search: JSON.parse(wantedKey) as Wanted }),
      SLOT_SEARCH_DEBOUNCE_MS,
    )
    return () => clearTimeout(timeout)
  }, [stale, held, wantedKey])

  /** Searches at once (search button, Cmd+K link). */
  const apply = React.useCallback((search: Wanted) => setApplied({ search }), [])

  return {
    search: applied?.search ?? null,
    submitted: applied !== null,
    stale,
    invalid: applied !== null && applied.search === null && wanted === null,
    apply,
  }
}
