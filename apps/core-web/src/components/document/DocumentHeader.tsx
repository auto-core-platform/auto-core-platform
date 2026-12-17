import type { ReactNode } from 'react'

import { PageHeader } from '@/components/layout/PageHeader'
import { cn } from '@/lib/utils'

export interface DocumentHeaderProps {
  /** Trail above the title, e.g. a `Breadcrumbs` element. */
  breadcrumbs?: ReactNode
  /** Document number or name, rendered as the page h1. */
  title: ReactNode
  /** Status badge next to the title. */
  badge?: ReactNode
  /** One line under the title, e.g. "Customer · Vehicle · Plate". */
  subtitle?: ReactNode
  /** One line "what happens next", e.g. `DocumentNextStep`; shown above the progress. */
  nextStep?: ReactNode
  /** Progress through the document's steps, e.g. `ProgressSteps`. */
  progress?: ReactNode
  /** Further badges or notes under the progress. */
  meta?: ReactNode
  /** Secondary actions, top right. They wrap below the title on narrow screens. */
  actions?: ReactNode
  className?: string
}

/**
 * Header of a document page: breadcrumbs, title with status badge, subtitle, progress and secondary actions. The main
 * action of the page does not live here, it belongs into `DocumentTotalsBar`.
 */
export function DocumentHeader({
  breadcrumbs,
  title,
  badge,
  subtitle,
  nextStep,
  progress,
  meta,
  actions,
  className,
}: DocumentHeaderProps) {
  const hasRows = Boolean(nextStep || progress || meta)
  return (
    <PageHeader
      title={title}
      badge={badge}
      description={subtitle ? <p className="min-w-0 break-words">{subtitle}</p> : undefined}
      breadcrumbs={breadcrumbs}
      actions={actions}
      actionsLastOnMobile={Boolean(nextStep)}
      className={cn('mb-0 gap-3', className)}
    >
      {hasRows ? (
        <div className="flex min-w-0 flex-col gap-2" data-testid="document-header-rows">
          {nextStep}
          {progress}
          {meta}
        </div>
      ) : null}
    </PageHeader>
  )
}
