/** Shared Tailwind classes for workshop board swimlane columns (tablet + desktop). */
export const workshopBoardColumnClassName = [
  'flex flex-col rounded-lg border bg-muted/50 transition-colors',
  // Tablet (768–1023px): stack full-width columns — no clipped horizontal overflow.
  'w-full min-w-0 max-w-full flex-shrink-0',
  // Desktop board: fixed-width lanes in a horizontal scroller with scroll snap.
  'lg:min-w-[240px] lg:w-72 lg:max-w-none lg:flex-shrink-0 lg:snap-start',
].join(' ')

/** Extra classes for the "Unassigned" lane: pinned to the left edge of the horizontal scroller. */
export const workshopBoardUnassignedColumnClassName = 'lg:sticky lg:left-0 lg:z-10 lg:bg-muted'

/** Count badge classes; the unassigned lane is highlighted while it still holds orders. */
export function workshopBoardCountBadgeClassName(highlight: boolean): string {
  return `text-xs font-medium rounded-full px-2 py-0.5 tabular-nums ${
    highlight ? 'bg-primary text-primary-foreground' : 'bg-border text-muted-foreground'
  }`
}

/**
 * While a card is dragged the desktop scroller drops scroll snap and smooth scrolling: both turn the
 * small auto-scroll steps into jumps of a whole column (AUT-3737).
 */
export function workshopBoardScrollerClassName(isDragging: boolean): string | undefined {
  return isDragging ? '[&_[role=region]]:snap-none [&_[role=region]]:scroll-auto' : undefined
}
