import { defaultRangeExtractor, type Range, type Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useRef } from 'react'

import { readListRowSize, readListScrollAnchor, rememberListRowSizes, rememberListScrollAnchor } from '@/lib/list-scroll-anchors'
import type { DataTableInfiniteView } from './use-data-table-infinite'

const OVERSCAN_ROWS = 8

type ScrollElement = Element | Window

function readScrollOffset(element: ScrollElement, horizontal: boolean, isRtl: boolean) {
  if ('scrollY' in element) return horizontal ? element.scrollX : element.scrollY
  return horizontal ? element.scrollLeft * (isRtl ? -1 : 1) : element.scrollTop
}

/**
 * Same scroll tracking as TanStack Virtual, except unmount clears the "scrolling ended" timer.
 * The library leaves that 150ms timeout running, and its React update throws `window is not defined`
 * once the test environment has torn the page down.
 */
export function observeScrollOffset<TScroll extends ScrollElement>(
  instance: Virtualizer<TScroll, Element>,
  onOffset: (offset: number, isScrolling: boolean) => void,
) {
  const element = instance.scrollElement
  const targetWindow = instance.targetWindow
  if (!element || !targetWindow) return

  let offset = 0
  let timeoutId: number | undefined
  const report = (isScrolling: boolean) => {
    offset = readScrollOffset(element, instance.options.horizontal, instance.options.isRtl)
    if (timeoutId !== undefined) targetWindow.clearTimeout(timeoutId)
    timeoutId = targetWindow.setTimeout(() => onOffset(offset, false), instance.options.isScrollingResetDelay)
    onOffset(offset, isScrolling)
  }
  const onScroll = () => report(true)
  report(false)
  element.addEventListener('scroll', onScroll, { passive: true })
  return () => {
    element.removeEventListener('scroll', onScroll)
    if (timeoutId !== undefined) targetWindow.clearTimeout(timeoutId)
  }
}

/** The row height measured on an earlier visit of this list, else the estimate. */
export function rowSizeEstimate(view: DataTableInfiniteView | undefined, rowKeys: readonly string[], fallback: number) {
  return (index: number) => (view && readListRowSize(view.restoreKey, rowKeys[index] ?? '')) || fallback
}

/**
 * Options shared by the table and the card list virtualizer. `pinnedIndex` (the roving-focus row) stays mounted,
 * so keyboard focus and the one tab stop never disappear with the render window. Disabled for offset tables.
 */
export function useDataTableVirtualOptions<TScroll extends Element | Window>(
  view: DataTableInfiniteView | undefined,
  rowKeys: readonly string[],
  pinnedIndex: number,
) {
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      if (pinnedIndex < 0 || pinnedIndex >= range.count || indexes.includes(pinnedIndex)) return indexes
      return [...indexes, pinnedIndex].sort((a, b) => a - b)
    },
    [pinnedIndex],
  )

  return {
    enabled: view !== undefined,
    count: view ? rowKeys.length : 0,
    overscan: OVERSCAN_ROWS,
    rangeExtractor,
    getItemKey: (index: number) => rowKeys[index] ?? index,
    onChange: (instance: Virtualizer<TScroll, Element>) => {
      if (!view) return
      rememberListRowSizes(view.restoreKey, instance.getVirtualItems())
      if (!instance.isScrolling || instance.scrollOffset === null) return
      const item = instance.getVirtualItemForOffset(instance.scrollOffset)
      const rowId = item ? rowKeys[item.index] : undefined
      if (item && rowId !== undefined) {
        rememberListScrollAnchor(view.restoreKey, { rowId, offset: instance.scrollOffset - item.start })
      }
    },
  }
}

/** Less than one viewport of loaded rows is left below the visible area (also true when the rows do not fill the viewport). */
function isWithinOneViewportOfEnd<TScroll extends Element | Window>(
  virtualizer: Virtualizer<TScroll, Element>,
  scrollMargin: number,
) {
  const viewport = virtualizer.scrollRect?.height ?? 0
  const below = virtualizer.getTotalSize() + scrollMargin - ((virtualizer.scrollOffset ?? 0) + viewport)
  return below <= viewport
}

function canRequestPage(view: DataTableInfiniteView | undefined, rowCount: number): view is DataTableInfiniteView {
  if (!view?.canLoadMore || rowCount === 0) return false
  return !view.isFetchingNextPage && !view.isFetchNextPageError && !view.isRefreshing
}

/**
 * Behaviour on top of a virtualizer: load ahead, restart at the top, restore the position after a detail view.
 * `scrollMargin` is the offset of a window-scrolled list from the top of the page.
 */
export function useDataTableVirtualEffects<TScroll extends Element | Window>(
  virtualizer: Virtualizer<TScroll, Element>,
  view: DataTableInfiniteView | undefined,
  rowKeys: readonly string[],
  scrollMargin = 0,
) {
  const rowCount = rowKeys.length
  const requestedAtCount = useRef<number | null>(null)

  // Load ahead, which also fills a viewport that starts out too short. One request per loaded count,
  // because fetchNextPage cancels a running fetch by default.
  useEffect(() => {
    if (!canRequestPage(view, rowCount) || requestedAtCount.current === rowCount) return
    if (!isWithinOneViewportOfEnd(virtualizer, scrollMargin)) return
    requestedAtCount.current = rowCount
    void view.fetchNextPage()
  })

  // A restart (new filter, sort, search or refresh) begins at page one at the top.
  const epoch = view?.epoch
  const lastEpoch = useRef(epoch)
  useEffect(() => {
    if (lastEpoch.current === epoch) return
    lastEpoch.current = epoch
    requestedAtCount.current = null
    virtualizer.scrollToOffset(0)
  }, [epoch, virtualizer])

  // Back from a detail view with the rows still cached: land on the same record at the same pixel offset.
  // Rows that load after mount mean the cache was gone, so the list starts at the top.
  const hadRowsAtMount = useRef(rowCount > 0)
  const restoreAttempted = useRef(false)
  const restoreKey = view?.restoreKey
  useEffect(() => {
    if (restoreAttempted.current) return
    restoreAttempted.current = true
    const anchor = restoreKey === undefined || !hadRowsAtMount.current ? undefined : readListScrollAnchor(restoreKey)
    const index = anchor ? rowKeys.indexOf(anchor.rowId) : -1
    // getOffsetForIndex leaves room for the sticky header above the row; the anchor is relative to the row itself.
    const offset = index < 0 ? undefined : virtualizer.getOffsetForIndex(index, 'start')?.[0]
    if (anchor && offset !== undefined) {
      virtualizer.scrollToOffset(offset + virtualizer.options.scrollPaddingStart + anchor.offset)
    }
  }, [restoreKey, rowKeys, virtualizer])
}
