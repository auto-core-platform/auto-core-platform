import { useEffect, useRef, useState } from 'react'

type HistoryTarget = { employeeId: string; day: string; eventId?: string }

type HistoryRevealParams = {
  employeeId: string
  day: string
  /** Nothing above or inside the history is still loading, so its position no longer moves. */
  ready: boolean
}

const HIGHLIGHT = 'data-review-target'
/** The table may still show its skeleton when the data is there; rows that show up later than this no longer move the page. */
const ROW_WAIT_MS = 3000

function findRow(container: HTMLElement, eventId: string | undefined) {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-row-id]'))
    .find((element) => element.dataset.rowId === eventId)
}

/**
 * AUT-3013: after "Prüfen" or a click on a name, jumps to the history heading, focuses it and
 * brings the affected entry into view, highlighted.
 */
export function useHistoryReveal({ employeeId, day, ready }: HistoryRevealParams) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const historyRef = useRef<HTMLDivElement>(null)
  const jumped = useRef<{ target: HistoryTarget; at: number } | null>(null)
  const scrolledToRow = useRef<HistoryTarget | null>(null)
  const [target, reveal] = useState<HistoryTarget | null>(null)

  // Every render, and on every change of the history's DOM: the table adds its rows without re-rendering the page.
  useEffect(() => {
    const container = historyRef.current
    if (!container || !ready || target?.employeeId !== employeeId || target.day !== day) return

    if (jumped.current?.target !== target) {
      jumped.current = { target, at: Date.now() }
      headingRef.current?.focus({ preventScroll: true })
      headingRef.current?.scrollIntoView?.({ block: 'start' })
    }
    const jumpedAt = jumped.current.at

    let row: HTMLElement | undefined
    const markRow = () => {
      row = findRow(container, target.eventId)
      if (!row) return
      row.setAttribute(HIGHLIGHT, '')
      if (scrolledToRow.current === target || Date.now() - jumpedAt > ROW_WAIT_MS) return
      scrolledToRow.current = target
      // Again: a heading near the end of a still short page could not reach the top before the rows were there.
      headingRef.current?.scrollIntoView?.({ block: 'start' })
      row.scrollIntoView?.({ block: 'nearest' })
    }
    markRow()
    const observer = new MutationObserver(markRow)
    observer.observe(container, { childList: true, subtree: true })

    return () => {
      observer.disconnect()
      row?.removeAttribute(HIGHLIGHT)
    }
  })

  return { headingRef, historyRef, reveal }
}
