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
  /** Full-width content below both columns. */
  below?: ReactNode
  className?: string
}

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
  className,
}: DocumentPageLayoutProps) {
  return (
    <div className={cn('@container/doc flex min-w-0 flex-col gap-6', className)} data-testid="document-page">
      {header}
      {facts}
      {notices}
      <div
        className={cn(
          'grid grid-cols-1 items-start gap-6',
          aside && '@min-[60rem]/doc:grid-cols-[minmax(0,1fr)_21.5rem]',
        )}
      >
        <div className="min-w-0 space-y-6" data-testid="document-main">
          {children}
        </div>
        {aside ? (
          <aside aria-label={asideLabel} className="min-w-0 space-y-6" data-testid="document-aside">
            {aside}
          </aside>
        ) : null}
      </div>
      {below}
    </div>
  )
}
