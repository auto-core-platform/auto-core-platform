import type * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * Container width at which the lines switch from one card per line to a table row.
 * `@xl` (36rem) fits the read-only rows and the create-page editor. The detail editor adds the
 * picked column: seven tracks with 35rem of fixed width plus gaps and padding need 41.5rem, so
 * below `@3xl` (48rem) its description column would collapse to nothing and overflow the card.
 */
export type LineTableAt = '@xl' | '@3xl'

/** Grid classes of the order line rows: a card per line on a narrow container, one table row from 42rem. */
export const LINE_ROW_BASE = 'grid items-start gap-x-3 gap-y-3 border-b px-4 py-4 @xl:items-center @xl:gap-y-0 @xl:py-2'

/** Same row for a table that only starts at `at`; the classes stay literal so Tailwind generates them. */
export function lineRowBase(at: LineTableAt): string {
  return at === '@xl'
    ? LINE_ROW_BASE
    : 'grid items-start gap-x-3 gap-y-3 border-b px-4 py-4 @3xl:items-center @3xl:gap-y-0 @3xl:py-2'
}

/** Header and row of the line grid; the header only shows in the table layout. */
export function LineHeaderRow({
  columns,
  children,
  at = '@xl',
}: {
  columns: string
  children: React.ReactNode
  at?: LineTableAt
}) {
  return (
    <div
      role="row"
      className={cn(
        'hidden border-b px-4 py-2 text-sm font-medium text-muted-foreground',
        at === '@xl' ? '@xl:grid @xl:gap-x-3' : '@3xl:grid @3xl:gap-x-3',
        columns,
      )}
    >
      {children}
    </div>
  )
}

/** Label above a value in the card layout; the column header names it in the table layout. */
export function CardLabel({
  htmlFor,
  children,
  at = '@xl',
}: {
  htmlFor?: string
  children: React.ReactNode
  at?: LineTableAt
}) {
  return (
    <label
      htmlFor={htmlFor}
      aria-hidden={htmlFor ? undefined : true}
      className={cn(
        'mb-1 block text-xs font-medium text-muted-foreground',
        at === '@xl' ? '@xl:hidden' : '@3xl:hidden',
      )}
    >
      {children}
    </label>
  )
}

/** Totals stay in view while the lines scroll; the phone keeps them after the last card. */
export function StickyTotals({ children }: { children: React.ReactNode }) {
  return <div data-sticky-totals className="bg-card md:flex md:flex-wrap md:items-stretch md:sticky md:bottom-0 md:z-10 md:rounded-b-xl">{children}</div>
}
