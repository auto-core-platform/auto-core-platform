import { useSyncExternalStore } from 'react'

/** Below lg the seven-day grid would need sideways scrolling: the week shows one list per day instead (AUT-2083). */
const COMPACT_QUERY = '(max-width: 1023px)'

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(COMPACT_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

export function usePlannerCompact(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(COMPACT_QUERY).matches,
    () => false,
  )
}
