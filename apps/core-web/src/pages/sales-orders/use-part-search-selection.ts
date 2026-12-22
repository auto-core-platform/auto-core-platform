import { useEffect, useState, type KeyboardEvent } from 'react'
import type { InventoryItem } from '@/api/types'
import { useCommandFirstHit } from '@/components/ui/use-search-hits'

export const FREE_LINE = 'free-line'

/** The part whose number was typed or scanned moves to the top. */
function exactFirst(hits: InventoryItem[], query: string): InventoryItem[] {
  const term = query.trim().toLowerCase()
  const isExact = (hit: InventoryItem) => hit.sku.toLowerCase() === term
  return [...hits].sort((a, b) => Number(isExact(b)) - Number(isExact(a)))
}

/**
 * Which entry of the part search Enter takes (AUT-3352): the first hit, the free line only if there is none.
 * While the search runs (`found` unset) Enter waits for the result and then takes the hit, never a free line.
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
    [...hits.map((hit) => hit.id), FREE_LINE],
    Boolean(found) || (failed && arrowed),
  )

  const reset = () => {
    setWaitingFor(null)
    setArrowed(false)
  }

  useEffect(() => {
    if (waitingFor === null || !freeLineOffered) return
    setWaitingFor(null)
    const hit = exactFirst(found ?? [], query)[0]
    if (hit && waitingFor === query) onPick(hit)
  }, [waitingFor, freeLineOffered, found, query, onPick])

  return {
    hits,
    freeLineOffered,
    reset,
    commandProps: {
      ...firstHit,
      // Resting the mouse over an entry must not change what Enter takes.
      disablePointerSelection: true,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        firstHit.onKeyDown(event)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setArrowed(true)
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !freeLineOffered) setWaitingFor(query)
      },
    },
  }
}
