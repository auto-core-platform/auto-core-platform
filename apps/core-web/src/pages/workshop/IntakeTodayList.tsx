import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopPlanner, useWorkshopSettings } from '@/api/workshop'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { computePlannerQueryRange } from '@/features/workshop/planner/planner-page-layout'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import {
  buildIntakeTodayRows,
  filterIntakeTodayRows,
  type IntakeTodayRow,
  type IntakeTodayState,
} from './intake-today'

const DEFAULT_TIME_ZONE = 'Europe/Vienna'
const NOW_REFRESH_MS = 60_000

/** Wall clock that ticks every minute so open appointments turn overdue without a reload. */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

function rowHref(row: IntakeTodayRow) {
  const route = row.state === 'accepted' ? APP_ROUTE_PATHS.workshopOrderDetail : APP_ROUTE_PATHS.workshopOrderCheckIn
  return route.replace(':id', row.orderId)
}

function IntakeTodaySection({ title, rows, emptyText }: { title: string; rows: IntakeTodayRow[]; emptyText: string }) {
  const { t } = useTranslation('workshop')
  const badgeVariant: Record<IntakeTodayState, 'secondary' | 'destructive' | 'default'> = {
    expected: 'secondary',
    overdue: 'destructive',
    accepted: 'default',
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title} ({rows.length})</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <Empty className="border">
            <EmptyDescription>{emptyText}</EmptyDescription>
          </Empty>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={row.orderId}>
                <Link
                  to={rowHref(row)}
                  className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-2 hover:bg-muted/50"
                >
                  <span className="w-14 font-semibold tabular-nums">{row.time}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{row.customerName}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      {row.plate} · {row.vehicle}
                    </span>
                  </span>
                  <Badge variant={badgeVariant[row.state]}>{t(`intakeDashboard.today.state.${row.state}`)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

/** Today's appointments of the active site, narrowed by the search text; only for members who may read the planner. */
export function IntakeTodayList({ search }: { search: string }) {
  const access = useAccess()
  return can(access, 'workshop.planner.read') ? <IntakeTodayListBody search={search} /> : null
}

function IntakeTodayListBody({ search }: { search: string }) {
  const { t } = useTranslation('workshop')
  const { data: settings } = useWorkshopSettings()
  const timeZone = settings?.timezone ?? DEFAULT_TIME_ZONE
  const today = formatLocalDateInZone(new Date(), timeZone)
  const { from, to } = computePlannerQueryRange('day', today, timeZone)
  const { data, isLoading, isError } = useWorkshopPlanner(from, to)
  const now = useMinuteClock()

  const rows = useMemo(
    () => filterIntakeTodayRows(buildIntakeTodayRows(data?.bookings ?? [], now, data?.timezone ?? timeZone), search),
    [data, now, timeZone, search],
  )

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">{t('intakeDashboard.today.loading')}</p>
  }
  if (isError) {
    return <p role="alert" className="text-sm text-destructive">{t('intakeDashboard.today.loadError')}</p>
  }

  const expected = rows.filter((row) => row.state !== 'accepted')
  const accepted = rows.filter((row) => row.state === 'accepted')
  return (
    <div className="space-y-6">
      <IntakeTodaySection title={t('intakeDashboard.today.expectedTitle')} rows={expected} emptyText={t('intakeDashboard.today.expectedEmpty')} />
      <IntakeTodaySection title={t('intakeDashboard.today.acceptedTitle')} rows={accepted} emptyText={t('intakeDashboard.today.acceptedEmpty')} />
    </div>
  )
}
