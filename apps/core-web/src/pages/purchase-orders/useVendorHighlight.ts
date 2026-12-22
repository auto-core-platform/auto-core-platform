import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

/** Keys with which cmdk moves the highlight (the letters together with Ctrl). */
const NAVIGATION_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End'])
const CTRL_NAVIGATION_KEYS = new Set(['n', 'j', 'p', 'k'])

/**
 * AUT-3704: cmdk highlights the first row by itself, so Enter picked that vendor instead of the preselected one.
 * While the search is empty, the highlight stays on the selected row until the user moves it with the keyboard, and
 * Enter without a search text or a keyboard move does nothing once a vendor is selected.
 */
export function useVendorHighlight(selectedRow: string, hasSelection: boolean, brandFilter: string) {
  const [search, setSearch] = useState('')
  const [highlighted, setHighlighted] = useState(selectedRow)
  const listRef = useRef<HTMLDivElement>(null)
  const navigated = useRef(false)
  const searching = search.trim() !== ''

  useEffect(() => {
    navigated.current = false
    if (!searching && selectedRow) setHighlighted(selectedRow)
  }, [searching, selectedRow, brandFilter])

  /** cmdk reports the first row again after a search is cleared; that must not take the highlight. */
  const onHighlight = (value: string) => {
    if (searching || !selectedRow || navigated.current) setHighlighted(value)
  }

  useEffect(() => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[cmdk-item]') ?? []
    Array.from(rows)
      .find((row) => row.dataset.value === highlighted)
      ?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  const onKeyDown = (event: KeyboardEvent) => {
    if (NAVIGATION_KEYS.has(event.key) || (event.ctrlKey && CTRL_NAVIGATION_KEYS.has(event.key))) navigated.current = true
    else if (event.key === 'Enter' && hasSelection && !searching && !navigated.current) event.preventDefault()
  }

  return { search, setSearch, highlighted, onHighlight, listRef, onKeyDown }
}
