import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

type PageHeaderProps = {
  title: ReactNode
  description?: ReactNode
  /** Trail above the title, e.g. a `Breadcrumbs` element. */
  breadcrumbs?: ReactNode
  /** Next to the title, e.g. a status badge. Wraps below the title when the title is long. */
  badge?: ReactNode
  /** Left of the title, e.g. a back button. */
  leading?: ReactNode
  /** Page-level buttons, top right. They wrap below the title on narrow screens. */
  actions?: ReactNode
  /** Optional row under the title, e.g. tabs or filters. */
  children?: ReactNode
  /** Below 640px the actions move under `children`, e.g. so a "next step" line stays above large stacked buttons. */
  actionsLastOnMobile?: boolean
  /** The page shows one record; browser tests find its steps in this header (`e2e/pom/RecordPagePOM.ts`). */
  record?: boolean
  className?: string
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  leading,
  actions,
  children,
  actionsLastOnMobile = false,
  record = false,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn('mb-8 flex flex-col gap-4', className)} data-testid={record ? 'record-page-header' : undefined}>
      {breadcrumbs}
      <div className={cn('flex flex-wrap items-center justify-between gap-4', actionsLastOnMobile && 'max-sm:contents')}>
        <div className="flex min-w-0 items-center gap-4">
          {leading}
          <div className="min-w-0">
            {badge ? (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight">{title}</h1>
                {badge}
              </div>
            ) : (
              <h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1>
            )}
            {description ? <div className="text-sm text-muted-foreground">{description}</div> : null}
          </div>
        </div>
        {actions ? (
          <div className={cn('flex flex-wrap items-center gap-2 sm:justify-end', actionsLastOnMobile && 'max-sm:order-last')}>
            {actions}
          </div>
        ) : null}
      </div>
      {children}
    </header>
  )
}
