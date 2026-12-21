import * as React from 'react'

import type { SearchGroup } from '@/api/search'

const NAVIGATION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'])

/** Changes whenever a streamed group arrives or its rows change. */
export function searchGroupsSignature(groups: readonly SearchGroup[]): string {
  return groups.map((group) => `${group.type}:${group.results.map((result) => result.id).join(',')}`).join('|')
}

/**
 * Controlled cmdk selection: the first row stays selected while streamed groups arrive,
 * until the user navigates with the keyboard. A new search text starts over at the first row.
 */
export function usePaletteSelection(open: boolean, search: string, signature: string) {
  const [value, setValue] = React.useState('')
  const [list, setList] = React.useState<HTMLElement | null>(null)
  const [navigated, setNavigated] = React.useState(false)
  const [previous, setPrevious] = React.useState({ open, search })

  // New search text or a closed palette starts over: first row, no navigation yet.
  if (previous.open !== open || previous.search !== search) {
    setPrevious({ open, search })
    setNavigated(false)
    if (!open) setValue('')
  }

  React.useLayoutEffect(() => {
    if (!open || navigated) return
    const first = list?.querySelector('[cmdk-item]:not([aria-disabled="true"])')
    const firstValue = first?.getAttribute('data-value')
    if (firstValue) setValue(firstValue)
  }, [list, navigated, open, search, signature])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (NAVIGATION_KEYS.has(event.key)) setNavigated(true)
  }

  return { commandProps: { value, onValueChange: setValue }, setListElement: setList, onKeyDown }
}
