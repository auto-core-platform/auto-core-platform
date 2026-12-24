import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'

const TOP_VAR = '--bank-workspace-top'
const TOAST_CLEARANCE_VAR = '--sticky-bottom-chrome-h'

/** Scrolls `container` just far enough to show `target`; never moves the page. */
function revealWithin(container: HTMLElement, target: HTMLElement, bottomInset: number) {
  const box = container.getBoundingClientRect()
  const rect = target.getBoundingClientRect()
  const below = rect.bottom - (box.bottom - bottomInset)
  if (rect.top < box.top) container.scrollTop -= box.top - rect.top
  else if (below > 0) container.scrollTop += below
}

/**
 * Master-detail grid. From `lg` up it fills the rest of the viewport and each column scrolls on its own,
 * so the detail and its actions stay on screen for every row (AUT-2919). Below `lg` it is a plain stack.
 */
export function BankWorkspace({ compact, children }: { compact: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return
    const measure = () => {
      grid.style.setProperty(TOP_VAR, `${Math.round(grid.getBoundingClientRect().top + window.scrollY)}px`)
    }
    measure()
    // Content above (import status, gap warnings, filter errors) loads late and moves the grid.
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    const page = grid.closest('[data-bank-page]')
    if (page) observer.observe(page)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  // The actions now sit at the bottom edge of the screen: toasts must stay above them.
  useEffect(() => {
    if (compact) return
    const root = document.documentElement
    root.style.setProperty(TOAST_CLEARANCE_VAR, '112px')
    return () => {
      root.style.removeProperty(TOAST_CLEARANCE_VAR)
    }
  }, [compact])

  return (
    <div
      ref={ref}
      data-testid="bank-workspace"
      className="grid grid-cols-1 gap-6 lg:h-[max(24rem,calc(100dvh-var(--bank-workspace-top,24rem)-1.5rem))] lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)]"
    >
      {children}
    </div>
  )
}

export function BankListColumn({ selectedId, children }: { selectedId: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  // Arrow keys move the selection: keep the selected row visible in the scrolling list.
  useEffect(() => {
    const column = ref.current
    const row = column?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    if (column && row) revealWithin(column, row, 0)
  }, [selectedId])

  return (
    <div ref={ref} data-testid="bank-list-column" className="min-w-0 space-y-3 lg:col-span-5 lg:min-h-0 lg:overflow-y-auto lg:p-px">
      {children}
    </div>
  )
}

export function BankDetailColumn({
  transactionId,
  suggestionIndex,
  children,
}: {
  transactionId: string | null
  suggestionIndex: number
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)

  // A newly selected transaction starts at the top: amount and suggestions first.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0
  }, [transactionId])

  // Keys 1–3 pick a suggestion that Enter books: it must not stay hidden behind the pinned actions.
  useEffect(() => {
    const column = ref.current
    const card = column?.querySelector<HTMLElement>(`[data-suggestion-index="${suggestionIndex}"]`)
    // Index 0 on an unscrolled detail is the reset for a new transaction: keep the amount at the top.
    if (!column || !card || (suggestionIndex === 0 && column.scrollTop === 0)) return
    const actions = column.querySelector<HTMLElement>('[data-detail-actions]')
    revealWithin(column, card, actions?.offsetHeight ?? 0)
  }, [suggestionIndex])

  return (
    <div
      ref={ref}
      data-testid="bank-detail-column"
      className="min-w-0 lg:col-span-7 lg:flex lg:min-h-0 lg:flex-col lg:overflow-y-auto lg:scroll-pb-24"
    >
      {children}
    </div>
  )
}
