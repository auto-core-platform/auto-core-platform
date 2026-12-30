import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Breadcrumbs } from '@/components/navigation/Breadcrumbs'
import type { BreadcrumbItem } from '@/components/navigation/Breadcrumbs'

type PageContainerProps = {
  children: ReactNode
  className?: string
  /** Trail above the page content. The last item is the current page. */
  breadcrumbs?: BreadcrumbItem[]
}

/** A record page brings its own way back: on a phone its lines matter more than the trail. */
const RECORD_ON_PHONE = 'max-sm:has-[[data-testid=record-page-header]]:pt-2 max-sm:has-[[data-testid=record-page-header]]:[&>nav]:hidden'

/** Shared shell wrapper for admin routes — width from `--container-page` in index.css */
export function PageContainer({ children, className, breadcrumbs }: PageContainerProps) {
  return (
    <div className={cn('w-full max-w-page mx-auto p-4 md:p-6', RECORD_ON_PHONE, className)}>
      {breadcrumbs?.length ? <Breadcrumbs items={breadcrumbs} /> : null}
      {children}
    </div>
  )
}
