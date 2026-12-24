import type { ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'

export const MANAGEMENT_LINK =
  'inline-flex min-h-11 min-w-11 items-center underline-offset-4 hover:underline'

/** Frame of the management cards: title (with an optional hint beside it), then loading, error or the figures. */
export function ManagementCard({
  title,
  hint,
  testId,
  className,
  isError,
  onRetry,
  children,
}: {
  title: string
  hint?: ReactNode
  testId: string
  className?: string
  isError?: boolean
  onRetry?: () => void
  /** Undefined while the figures are loading. */
  children: ReactNode
}) {
  return (
    <Card data-testid={testId} className={className}>
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
          {hint}
        </div>
      </CardHeader>
      <CardContent>
        {isError && onRetry ? <DashboardCardError onRetry={onRetry} /> : (children ?? <Skeleton className="h-16 w-full" />)}
      </CardContent>
    </Card>
  )
}
