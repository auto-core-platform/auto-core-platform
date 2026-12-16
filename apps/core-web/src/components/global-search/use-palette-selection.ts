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
export function usePaletteSelection(search: string, signature: string) {
  const [value, setValue] = React.useState('')
  const [list, setList] = React.useState<HTMLElement | null>(null)
  // The search text the user navigated in; a different text means no navigation yet.
  const [navigatedIn, setNavigatedIn] = React.useState<string | null>(null)
  const navigated = navigatedIn === search

  React.useLayoutEffect(() => {
    if (navigated) return
    const first = list?.querySelector('[cmdk-item]:not([aria-disabled="true"])')
    const firstValue = first?.getAttribute('data-value')
    if (firstValue) setValue(firstValue)
  }, [list, navigated, search, signature])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (NAVIGATION_KEYS.has(event.key)) setNavigatedIn(search)
  }

  return { commandProps: { value, onValueChange: setValue }, setListElement: setList, onKeyDown }
}
