import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export interface DocumentPageLayoutProps {
  /** `DocumentHeader`. */
  header: ReactNode
  /** `DocumentFactsBar`, directly under the header. */
  facts?: ReactNode
  /** Full-width banners between the facts and the columns. */
  notices?: ReactNode
  /** Main column content (wide, left). */
  children: ReactNode
  /** Context column content (right). Below the main column while the page content is narrow. */
  aside?: ReactNode
  /** Translated accessible name of the context column landmark. */
  asideLabel?: string
  /**
   * With `wideMain`: keeps the context below the main column at every width, as one row. The element stays the same,
   * so a card in it keeps its state when this changes.
   */
  asideBelow?: boolean
  /** Full-width content below both columns. */
  below?: ReactNode
  /**
   * For a main column that is a wide table: a narrower context column, side by side only from 68rem, smaller gaps, and
   * two cards per row while it stacks below.
   */
  wideMain?: boolean
  className?: string
}

const COLUMNS = {
  standard: '@min-[60rem]/doc:grid-cols-[minmax(0,1fr)_20rem]',
  wideMain: '@min-[68rem]/doc:grid-cols-[minmax(0,1fr)_16.5rem]',
}

/** Cards of the context beside a wide table; below it, one row or two cards per row. */
const wideAside = (below: boolean) =>
  cn(
    'grid grid-cols-1 items-start gap-4',
    below
      ? '@min-[40rem]/doc:grid-cols-[minmax(0,1fr)_16.5rem]'
      : '@min-[40rem]/doc:grid-cols-2 @min-[68rem]/doc:grid-cols-1',
  )

/**
 * Page frame of a document (work order, sales order, ...): header, facts bar, then a wide main column with a context
 * column on the right. The switch is a container query on the page content, not the viewport, so it holds with the app
 * sidebar open or collapsed: side by side from 60rem of content width, otherwise the context column stacks below main.
 */
export function DocumentPageLayout({
  header,
  facts,
  notices,
  children,
  aside,
  asideLabel,
  asideBelow = false,
  below,
  wideMain = false,
  className,
}: DocumentPageLayoutProps) {
  return (
    <div className={cn('@container/doc flex min-w-0 flex-col', wideMain ? 'gap-4' : 'gap-6', className)} data-testid="document-page">
      {header}
      {facts}
      {notices}
      <div
        className={cn(
          'grid grid-cols-1 items-start',
          wideMain ? 'gap-4' : 'gap-6',
          aside && !asideBelow && COLUMNS[wideMain ? 'wideMain' : 'standard'],
        )}
      >
        <div className="min-w-0 space-y-6" data-testid="document-main">
          {children}
        </div>
        {aside ? (
          <aside
            aria-label={asideLabel}
            className={cn('min-w-0', wideMain ? wideAside(asideBelow) : 'space-y-6')}
            data-testid="document-aside"
          >
            {aside}
          </aside>
        ) : null}
      </div>
      {below}
    </div>
  )
}
