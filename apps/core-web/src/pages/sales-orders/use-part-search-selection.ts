import { useEffect, useState, type KeyboardEvent } from 'react'
import type { InventoryItem } from '@/api/types'
import { useCommandFirstHit } from '@/components/ui/use-search-hits'
import { compactSearchText } from '@/lib/search-normalize'
import { partSearchValues } from './part-search-successor'

export const FREE_LINE = 'free-line'
export const LABOR_LINE = 'labor-line'

/** 0: the typed number as written, 1: the same without separators ("OF1025" for "OF-1025"), 2: any other hit. */
function skuRank(hit: InventoryItem, query: string): number {
  if (hit.sku.toLowerCase() === query.trim().toLowerCase()) return 0
  return compactSearchText(hit.sku) === compactSearchText(query) ? 1 : 2
}

/** The part whose number was typed or scanned moves to the top. */
function exactFirst(hits: InventoryItem[], query: string): InventoryItem[] {
  return [...hits].sort((a, b) => skuRank(a, query) - skuRank(b, query))
}

/**
 * The hit that may be taken before the user has seen the list: the only one, or the only one with the typed number.
 * The search returns at most ten parts in no set order, so the first of several can be any part.
 */
function unambiguousHit(hits: InventoryItem[], query: string): InventoryItem | undefined {
  if (hits.length === 1) return hits[0]
  const [first, second] = exactFirst(hits, query)
  if (!first || skuRank(first, query) === 2) return undefined
  return second && skuRank(second, query) === skuRank(first, query) ? undefined : first
}

/**
 * Which entry of the part search Enter takes (AUT-3352): the first hit, the free line only if there is none.
 * While the search runs (`found` unset) Enter waits for the result and then takes an unambiguous hit, never a free line.
 * Several hits without the typed number stay listed, so a second Enter confirms the marked one.
 * After a failed search the free line needs an arrow key or a click.
 */
export function usePartSearchSelection({
  query,
  found,
  failed,
  onPick,
}: {
  query: string
  found: InventoryItem[] | undefined
  failed: boolean
  onPick: (item: InventoryItem) => void
}) {
  const [waitingFor, setWaitingFor] = useState<string | null>(null)
  const [arrowed, setArrowed] = useState(false)
  const hits = exactFirst(found ?? [], query)
  const freeLineOffered = Boolean(found) || failed
  const firstHit = useCommandFirstHit(
    [...partSearchValues(hits), FREE_LINE, LABOR_LINE],
    Boolean(found) || (failed && arrowed),
  )

  const reset = () => {
    setWaitingFor(null)
    setArrowed(false)
    // An arrow choice ends with the typed text and the popover.
    firstHit.onValueChange('')
  }

  useEffect(() => {
    if (waitingFor === null || !freeLineOffered) return
    setWaitingFor(null)
    const hit = unambiguousHit(found ?? [], query)
    if (hit && waitingFor === query) onPick(hit)
  }, [waitingFor, freeLineOffered, found, query, onPick])

  return {
    hits,
    freeLineOffered,
    reset,
    /** Takes the unambiguous hit of `text` once its result is there, as an early Enter does. */
    takeWhenFound: setWaitingFor,
    commandProps: {
      ...firstHit,
      // Resting the mouse over an entry must not change what Enter takes.
      disablePointerSelection: true,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        firstHit.onKeyDown(event)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          // After a failed search nothing is marked: the first arrow key marks the free line, not the entry after it.
          if (failed && !arrowed) event.preventDefault()
          setArrowed(true)
        }
        const early = event.key === 'Enter' && !event.nativeEvent.isComposing && !freeLineOffered
        // An empty field names no part.
        if (early && query.trim()) setWaitingFor(query)
      },
    },
  }
}
