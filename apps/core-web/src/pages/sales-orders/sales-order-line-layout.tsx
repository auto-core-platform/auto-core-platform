import type * as React from 'react'
import { cn } from '@/lib/utils'

/** Grid classes of the order line rows: a card per line on a narrow container, one table row from 42rem. */
export const LINE_ROW_BASE = 'grid items-start gap-x-3 gap-y-3 border-b px-4 py-4 @xl:items-center @xl:gap-y-0 @xl:py-2'

/** Header and row of the line grid; the header only shows in the table layout. */
export function LineHeaderRow({ columns, children }: { columns: string; children: React.ReactNode }) {
  return (
    <div role="row" className={cn('hidden border-b px-4 py-2 text-sm font-medium text-muted-foreground @xl:grid @xl:gap-x-3', columns)}>
      {children}
    </div>
  )
}

/** Label above a value in the card layout; the column header names it in the table layout. */
export function CardLabel({ htmlFor, children }: { htmlFor?: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} aria-hidden={htmlFor ? undefined : true} className="mb-1 block text-xs font-medium text-muted-foreground @xl:hidden">
      {children}
    </label>
  )
}
