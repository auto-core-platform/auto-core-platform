import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export interface DocumentPageLayoutProps {
  /** Title line of the document with its actions. */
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
  /** Full-width content below both columns. */
  below?: ReactNode
  /** `DocumentTotalsBar`: a direct child of the page, so it sticks over its whole height. */
  footer?: ReactNode
  /**
   * For a main column that is a wide table: a narrower context column, side by side only from 64rem, smaller gaps, and
   * two cards per row while it stacks below.
   */
  wideMain?: boolean
  className?: string
}

const COLUMNS = {
  standard: '@min-[60rem]/doc:grid-cols-[minmax(0,1fr)_20rem] @min-[100rem]/doc:grid-cols-[minmax(0,1fr)_26rem]',
  wideMain: '@min-[64rem]/doc:grid-cols-[minmax(0,1fr)_18rem] @min-[76rem]/doc:grid-cols-[minmax(0,1fr)_21rem] @min-[100rem]/doc:grid-cols-[minmax(0,1fr)_28rem]',
}

/** Cards of the context beside a wide table; below it, two cards per row. */
const WIDE_ASIDE = 'grid grid-cols-1 items-start gap-3 @min-[40rem]/doc:grid-cols-2 @min-[64rem]/doc:grid-cols-1'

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
  below,
  footer,
  wideMain = false,
  className,
}: DocumentPageLayoutProps) {
  return (
    <div className={cn('@container/doc flex min-w-0 flex-col', wideMain ? 'gap-4' : 'gap-6', className)} data-document-canvas="" data-testid="document-page">
      {header}
      {facts}
      {notices}
      <div
        className={cn(
          'grid grid-cols-1 items-start',
          wideMain ? 'gap-x-4 gap-y-3' : 'gap-6',
          aside && COLUMNS[wideMain ? 'wideMain' : 'standard'],
        )}
      >
        <div className={cn('min-w-0', wideMain ? 'space-y-3' : 'space-y-6')} data-testid="document-main">
          {children}
        </div>
        {aside ? (
          <aside
            aria-label={asideLabel}
            className={cn('min-w-0', wideMain ? WIDE_ASIDE : 'space-y-6')}
            data-testid="document-aside"
          >
            {aside}
          </aside>
        ) : null}
      </div>
      {below}
      {footer}
    </div>
  )
}
