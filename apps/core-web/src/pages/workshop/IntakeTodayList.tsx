import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopPlanner, useWorkshopSettings } from '@/api/workshop'
import { Badge } from '@/components/ui/badge'
import { StartServiceDialog } from '@/components/workshop/StartServiceDialog'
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

const ROW_CLASS = 'flex min-h-11 w-full flex-wrap items-center gap-x-4 gap-y-1 py-2 text-left hover:bg-muted/50'

const BADGE_VARIANT: Record<IntakeTodayState, 'secondary' | 'destructive' | 'default'> = {
  expected: 'secondary',
  overdue: 'destructive',
  accepted: 'default',
}

function IntakeTodayRowContent({ row }: { row: IntakeTodayRow }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <span className="w-14 font-semibold tabular-nums">{row.time}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.customerName}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {row.plate} · {row.vehicle}
        </span>
      </span>
      <Badge variant={BADGE_VARIANT[row.state]}>{t(`intakeDashboard.today.state.${row.state}`)}</Badge>
    </>
  )
}

/** An open appointment is accepted via the service dialog (SCHEDULED -> INTAKE); everything else opens the order. */
function IntakeTodayRowItem({ row, onAccept }: { row: IntakeTodayRow; onAccept?: (row: IntakeTodayRow) => void }) {
  const { t } = useTranslation('workshop')
  const label = [row.time, row.customerName, row.plate, t(`intakeDashboard.today.state.${row.state}`)].join(' ')
  const orderHref = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', row.orderId)
  return (
    <li>
      {onAccept ? (
        <button type="button" aria-label={label} className={ROW_CLASS} onClick={() => onAccept(row)}>
          <IntakeTodayRowContent row={row} />
        </button>
      ) : (
        <Link to={orderHref} aria-label={label} className={ROW_CLASS}>
          <IntakeTodayRowContent row={row} />
        </Link>
      )}
    </li>
  )
}

function IntakeTodaySection({
  title,
  rows,
  emptyText,
  hideWhenEmpty,
  onAccept,
}: {
  title: string
  rows: IntakeTodayRow[]
  emptyText: string
  hideWhenEmpty: boolean
  onAccept?: (row: IntakeTodayRow) => void
}) {
  if (hideWhenEmpty && rows.length === 0) return null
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
              <IntakeTodayRowItem key={row.orderId} row={row} onAccept={row.customerId ? onAccept : undefined} />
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
  return can(access, 'workshop.planner.read') ? (
    <IntakeTodayListBody search={search} canAccept={can(access, 'workshop.order.create')} />
  ) : null
}

function IntakeTodayListBody({ search, canAccept }: { search: string; canAccept: boolean }) {
  const [accepting, setAccepting] = useState<IntakeTodayRow | null>(null)
  const { t } = useTranslation('workshop')
  const { data: settings } = useWorkshopSettings()
  const timeZone = settings?.timezone ?? DEFAULT_TIME_ZONE
  const today = formatLocalDateInZone(new Date(), timeZone)
  const { from, to } = computePlannerQueryRange('day', today, timeZone)
  const { data, isLoading, isError } = useWorkshopPlanner(from, to)
  const now = useMinuteClock()

  const rows = useMemo(
    () => filterIntakeTodayRows(buildIntakeTodayRows(data?.bookings ?? [], now, data?.timezone ?? timeZone, { fromMs: Date.parse(from), toMs: Date.parse(to) }), search),
    [data, now, timeZone, from, to, search],
  )

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">{t('intakeDashboard.today.loading')}</p>
  }
  if (isError) {
    return <p role="alert" className="text-sm text-destructive">{t('intakeDashboard.today.loadError')}</p>
  }

  const searching = search.trim() !== ''
  const expected = rows.filter((row) => row.state !== 'accepted')
  const accepted = rows.filter((row) => row.state === 'accepted')
  return (
    <div className="space-y-6">
      <IntakeTodaySection title={t('intakeDashboard.today.expectedTitle')} rows={expected} emptyText={t('intakeDashboard.today.expectedEmpty')} hideWhenEmpty={searching} onAccept={canAccept ? setAccepting : undefined} />
      <IntakeTodaySection title={t('intakeDashboard.today.acceptedTitle')} rows={accepted} emptyText={t('intakeDashboard.today.acceptedEmpty')} hideWhenEmpty={searching} />
      {accepting && accepting.customerId && (
        <StartServiceDialog
          open
          onOpenChange={(open) => !open && setAccepting(null)}
          customerId={accepting.customerId}
          vehicleId={accepting.vehicleId}
          vehicleDescription={`${accepting.vehicle} ${accepting.plate}`.trim()}
          offerCheckIn
        />
      )}
    </div>
  )
}
