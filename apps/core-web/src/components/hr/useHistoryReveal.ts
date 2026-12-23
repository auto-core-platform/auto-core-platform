import { useEffect, useRef, useState } from 'react'

type HistoryTarget = { employeeId: string; day: string; eventId?: string }

type HistoryRevealParams = {
  employeeId: string
  day: string
  /** Nothing above or inside the history is still loading, so its position no longer moves. */
  ready: boolean
}

const HIGHLIGHT = 'data-review-target'

/**
 * AUT-3013: after "Prüfen" or a click on a name, jumps to the history heading, focuses it and
 * brings the affected entry into view, highlighted.
 */
export function useHistoryReveal({ employeeId, day, ready }: HistoryRevealParams) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const historyRef = useRef<HTMLDivElement>(null)
  const revealed = useRef<HistoryTarget | null>(null)
  const [target, reveal] = useState<HistoryTarget | null>(null)

  // Every render: the rows of the history can be replaced by a refetch.
  useEffect(() => {
    if (!ready || target?.employeeId !== employeeId || target.day !== day) return
    const row = Array.from(historyRef.current?.querySelectorAll<HTMLElement>('[data-row-id]') ?? [])
      .find((element) => element.dataset.rowId === target.eventId)
    row?.setAttribute(HIGHLIGHT, '')

    if (revealed.current !== target) {
      revealed.current = target
      headingRef.current?.focus({ preventScroll: true })
      headingRef.current?.scrollIntoView?.({ block: 'start' })
      row?.scrollIntoView?.({ block: 'nearest' })
    }

    return () => row?.removeAttribute(HIGHLIGHT)
  })

  return { headingRef, historyRef, reveal }
}
