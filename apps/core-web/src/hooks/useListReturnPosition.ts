import { useEffect, useRef, useState, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

import { PEEK_SEARCH_PARAM } from '@/features/peek/peek-search-param'
import { readListReturnPosition, rememberListReturnPosition, type ListReturnPosition } from '@/lib/list-scroll-anchors'

/** How long the row used last stays marked after the way back. */
const HIGHLIGHT_MS = 2500
/** Frames to wait for virtualized rows to take their height before giving up on the exact position. */
const RESTORE_FRAMES = 20

/** The list and its filters; the peek panel is not part of the place in the list. */
function pageKeyOf(pathname: string, search: string) {
  const params = new URLSearchParams(search)
  params.delete(PEEK_SEARCH_PARAM)
  return `${pathname}?${params}`
}

const scrollBoxOf = (root: HTMLElement) => root.querySelector('table')?.parentElement ?? null

function highlightRow(root: HTMLElement, rowId: string) {
  const row = root.querySelector(`[data-table-row][data-row-id="${CSS.escape(rowId)}"]`)
  if (!row) return false
  row.setAttribute('data-returned', 'true')
  setTimeout(() => row.removeAttribute('data-returned'), HIGHLIGHT_MS)
  return true
}

/** Scrolls until page and table are back where they were, then marks the row. Returns the cancel function. */
function restorePosition(root: HTMLElement, position: ListReturnPosition, done: () => void) {
  let frame = 0
  let request = 0
  const step = () => {
    const box = scrollBoxOf(root)
    window.scrollTo(0, position.windowY)
    if (box) box.scrollTop = position.boxTop
    frame += 1
    const reached = Math.abs(window.scrollY - position.windowY) < 2 && Math.abs((box?.scrollTop ?? position.boxTop) - position.boxTop) < 2
    // Two frames at least: the virtualized table restores its own anchor in the first one.
    if (frame < 2 || (!reached && frame < RESTORE_FRAMES)) {
      request = requestAnimationFrame(step)
      return
    }
    if (position.rowId) highlightRow(root, position.rowId)
    done()
  }
  request = requestAnimationFrame(step)
  return () => cancelAnimationFrame(request)
}

/**
 * AUT-4026: "back" from a detail page puts a long list where it was and marks the row used last. Only a history
 * step back (or forward) restores; a fresh visit starts at the top. `ready` means the rows are on screen.
 */
export function useListReturnPosition(rootRef: RefObject<HTMLElement | null>, ready: boolean) {
  const { pathname, search } = useLocation()
  const navigationType = useNavigationType()
  const pageKey = pageKeyOf(pathname, search)
  const [pending] = useState(() => (navigationType === 'POP' ? readListReturnPosition(pageKey) : undefined))
  const restored = useRef(pending === undefined)
  const rowId = useRef(pending?.rowId)
  const current = useRef({ pageKey, pathname })
  useEffect(() => {
    current.current = { pageKey, pathname }
  }, [pageKey, pathname])

  useEffect(() => {
    const save = () => {
      const root = rootRef.current
      // Scrolling of the page being opened, and of the list before it is back in place, is not a position to keep.
      if (!root || !restored.current || window.location.pathname !== current.current.pathname) return
      rememberListReturnPosition(current.current.pageKey, {
        windowY: window.scrollY,
        boxTop: scrollBoxOf(root)?.scrollTop ?? 0,
        rowId: rowId.current,
      })
    }
    const noteRow = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element) || !rootRef.current?.contains(target)) return
      const used = target.closest('[data-table-row]')?.getAttribute('data-row-id')
      if (!used) return
      rowId.current = used
      save()
    }
    const options = { capture: true, passive: true }
    document.addEventListener('scroll', save, options)
    document.addEventListener('pointerdown', noteRow, options)
    document.addEventListener('keydown', noteRow, options)
    return () => {
      document.removeEventListener('scroll', save, options)
      document.removeEventListener('pointerdown', noteRow, options)
      document.removeEventListener('keydown', noteRow, options)
    }
  }, [rootRef])

  useEffect(() => {
    const root = rootRef.current
    if (!pending || restored.current || !ready || !root) return undefined
    return restorePosition(root, pending, () => {
      restored.current = true
    })
  }, [pending, ready, rootRef])
}
