import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export const DUE_CARD_WINDOWS = [30, 60, 90] as const

/** One card with the 30/60/90-day numbers side by side (AUT-2851). */
export function DashboardDueWindowsCard({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        {note}
      </CardHeader>
      <CardContent className="grid grid-cols-3 gap-2">{children}</CardContent>
    </Card>
  )
}

type DashboardDueWindowTileProps = {
  to: string
  /** The full link name, e.g. "Pickerl fällig in 30 Tagen"; the tile shows only the days and the number. */
  name: string
  days: number
  count: number
  isLoading: boolean
  isError: boolean
  onRetry: () => void
}

/** One number of a due-windows card: a link to the filtered list. The retry of a failed load stays outside the link. */
export function DashboardDueWindowTile({ to, name, days, count, isLoading, isError, onRetry }: DashboardDueWindowTileProps) {
  const { t } = useTranslation('vehicles')
  const value = isLoading ? <Skeleton className="h-9 w-12" /> : count
  return (
    <div className="min-w-0 rounded-md border">
      <Link
        to={to}
        className="flex min-h-11 flex-col rounded-md p-2 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="sr-only">{name}</span>
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          {t('dashboardWidgets.dueWindowDays', { count: days })}
        </span>
        <span className="text-3xl font-bold">{isError ? '–' : value}</span>
      </Link>
      {isError ? (
        <div className="px-2 pb-2">
          <DashboardCardError compact showPlaceholder={false} onRetry={onRetry} />
        </div>
      ) : null}
    </div>
  )
}
