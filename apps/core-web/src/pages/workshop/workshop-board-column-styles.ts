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

/** Column classes by state: reassign lane, drag-over, and dimmed for a mechanic on leave (AUT-1868). */
export function boardColumnStateClassName(state: { isReassign: boolean; isOver: boolean; onLeave: boolean }): string {
  let border = 'border-border'
  if (state.isReassign) border = 'border-2 border-foreground/40'
  else if (state.isOver) border = 'border-muted-foreground/60 bg-muted'
  return `${workshopBoardColumnClassName} ${border}${state.onLeave ? ' opacity-70' : ''}`
}
