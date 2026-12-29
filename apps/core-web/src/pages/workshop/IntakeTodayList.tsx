import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopIntakeDay, useWorkshopPlanner, useWorkshopSettings } from '@/api/workshop'
import { Badge } from '@/components/ui/badge'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { computePlannerQueryRange } from '@/features/workshop/planner/planner-page-layout'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DateField } from '@/components/ui/date-field'
import { Button } from '@/components/ui/button'
import { addLocalDays, formatLocalDateInZone, localDateRangeToUtc } from '@/lib/format/timezone'
import {
  buildIntakeAcceptedRows,
  buildIntakeTodayRows,
  buildOverdueIntakeRows,
  filterIntakeTodayRows,
  hasHiddenIntakeAppointments,
  intakeAppointments,
  type IntakeTodayRow,
  type IntakeTodayState,
} from './intake-today'

const DEFAULT_TIME_ZONE = 'Europe/Vienna'
const NOW_REFRESH_MS = 60_000
/** Open appointments of the last days (within the planner's 8-day range limit) stay on the list as overdue until they are accepted or moved. */
const OVERDUE_LOOKBACK_DAYS = 7
const BRING_LOOKAHEAD_DAYS = 7

/** Wall clock that ticks every minute so open appointments turn overdue without a reload. */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

const ROW_CLASS = 'flex min-h-11 min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-4 gap-y-1 py-2 text-left hover:bg-muted/50'

const BADGE_VARIANT: Record<IntakeTodayState, 'secondary' | 'destructive' | 'default'> = {
  expected: 'secondary',
  overdue: 'destructive',
  accepted: 'default',
}

function IntakeTodayRowContent({ row, showDate }: { row: IntakeTodayRow; showDate: boolean }) {
  return (
    <>
      <span className={showDate ? 'w-28 font-semibold tabular-nums' : 'w-14 font-semibold tabular-nums'}>
        {showDate ? `${row.date} ${row.time}` : row.time}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.customerName}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {[row.plate, row.vehicle].filter(Boolean).join(' · ')}
        </span>
        {row.concern ? <span className="block truncate text-sm">{row.concern}</span> : null}
        <IntakeRowBadges row={row} />
      </span>
    </>
  )
}

/** Under the texts, so they never squeeze the name on a phone. */
function IntakeRowBadges({ row }: { row: IntakeTodayRow }) {
  const { t } = useTranslation('workshop')
  const showState = row.state !== 'accepted'
  if (!showState && !row.loanerCar) return null
  return (
    <span className="mt-1 flex flex-wrap gap-2">
      {showState ? <Badge variant={BADGE_VARIANT[row.state]}>{t(`intakeDashboard.today.state.${row.state}`)}</Badge> : null}
      {row.loanerCar ? <Badge variant="outline">{t('intakeDashboard.today.loanerCar')}</Badge> : null}
    </span>
  )
}

/** One click into the vehicle check-in; a plain badge for members who may not open it. */
function CheckInOpenMark({ row }: { row: IntakeTodayRow }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const label = t('intakeDashboard.today.checkInOpen')
  if (!can(access, 'workshop.check_in.read')) return <Badge variant="secondary">{label}</Badge>
  return (
    <Link
      to={APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', row.orderId)}
      aria-label={`${label}: ${[row.customerName, row.plate].filter(Boolean).join(' ')}`}
      className="inline-flex min-h-11 min-w-11 items-center"
    >
      <Badge variant="destructive">{label}</Badge>
    </Link>
  )
}

/** A second visit is not accepted again: its arrival is checked in on the order (AUT-4621). */
function canBeAccepted(row: IntakeTodayRow): boolean {
  return Boolean(row.customerId && row.vehicleId) && !row.secondVisit
}

/** An open appointment is accepted via the service dialog (SCHEDULED -> INTAKE); everything else opens the order. */
function IntakeTodayRowItem({ row, showDate, onAccept }: { row: IntakeTodayRow; showDate: boolean; onAccept?: (row: IntakeTodayRow) => void }) {
  const { t } = useTranslation('workshop')
  const label = [
    showDate ? row.date : null,
    row.time,
    row.customerName,
    row.plate,
    row.concern,
    row.loanerCar ? t('intakeDashboard.today.loanerCar') : null,
    t(`intakeDashboard.today.state.${row.state}`),
  ]
    .filter(Boolean)
    .join(' ')
  const orderHref = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', row.orderId)
  return (
    <li className="flex flex-wrap items-center justify-end gap-x-3">
      {onAccept ? (
        <button type="button" aria-label={label} className={ROW_CLASS} onClick={() => onAccept(row)}>
          <IntakeTodayRowContent row={row} showDate={showDate} />
        </button>
      ) : (
        <Link to={orderHref} aria-label={label} className={ROW_CLASS}>
          <IntakeTodayRowContent row={row} showDate={showDate} />
        </Link>
      )}
      {row.checkInOpen ? <CheckInOpenMark row={row} /> : null}
    </li>
  )
}

function IntakeTodaySection({
  title,
  rows,
  emptyText,
  hideWhenEmpty,
  showDate = false,
  onAccept,
}: {
  title: string
  rows: IntakeTodayRow[]
  emptyText: string
  hideWhenEmpty: boolean
  showDate?: boolean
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
              <IntakeTodayRowItem key={row.orderId} row={row} showDate={showDate} onAccept={canBeAccepted(row) ? onAccept : undefined} />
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

/** Planner range of the open appointments before today; empty strings keep the query off for any other day. */
function overdueRange(isToday: boolean, today: string, timeZone: string) {
  return isToday ? localDateRangeToUtc(addLocalDays(today, -OVERDUE_LOOKBACK_DAYS), today, timeZone) : { from: '', to: '' }
}

/** The day to list (today unless another one is picked) with the matching planner rows and, for today, overdue ones. */
function useIntakeDay(search: string) {
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const { data: settings } = useWorkshopSettings()
  const timeZone = settings?.timezone ?? DEFAULT_TIME_ZONE
  const today = formatLocalDateInZone(new Date(), timeZone)
  const date = pickedDate ?? today
  const isToday = date === today
  const { from, to } = computePlannerQueryRange('day', date, timeZone)
  // AUT-4622: a car brought on this day can have its work up to a week later; the planner answers at most 8 days.
  const workRange = localDateRangeToUtc(date, addLocalDays(date, BRING_LOOKAHEAD_DAYS), timeZone)
  const before = overdueRange(isToday, today, timeZone)
  const { data, isLoading, isError } = useWorkshopPlanner(workRange.from, workRange.to)
  const { data: earlier } = useWorkshopPlanner(before.from, before.to)
  const dayRange = localDateRangeToUtc(date, addLocalDays(date, 1), timeZone)
  const taken = useWorkshopIntakeDay(dayRange.from, dayRange.to)
  const now = useMinuteClock()

  const rows = useMemo(
    () => filterIntakeTodayRows(buildIntakeTodayRows(intakeAppointments(data), now, data?.timezone ?? timeZone, { fromMs: Date.parse(from), toMs: Date.parse(to) }), search),
    [data, now, timeZone, from, to, search],
  )
  const overdue = useMemo(() => {
    if (!isToday) return []
    // Brought yesterday or earlier for work from today on: only the day's range holds those.
    const known = new Map([...intakeAppointments(earlier), ...intakeAppointments(data)].map((entry) => [entry.orderId, entry]))
    return filterIntakeTodayRows(buildOverdueIntakeRows([...known.values()], now, earlier?.timezone ?? timeZone, Date.parse(from)), search)
  }, [isToday, earlier, data, now, timeZone, from, search])
  const accepted = useMemo(
    () => filterIntakeTodayRows(buildIntakeAcceptedRows(taken.data?.orders ?? [], taken.data?.timezone ?? timeZone), search),
    [taken.data, timeZone, search],
  )
  const truncated = hasHiddenIntakeAppointments(data) || (isToday && hasHiddenIntakeAppointments(earlier))
  return { date, isToday, setPickedDate, rows, overdue, accepted, truncated, isLoading: isLoading || taken.isLoading, isError: isError || taken.isError }
}

function IntakeDayPicker({ date, isToday, onChange }: { date: string; isToday: boolean; onChange: (date: string | null) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DateField value={date} onChange={(next) => onChange(next || null)} aria-label={t('intakeDashboard.today.dateLabel')} className="w-44" />
      {isToday ? null : (
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => onChange(null)}>
          {t('intakeDashboard.today.backToToday')}
        </Button>
      )}
    </div>
  )
}

type IntakeDay = ReturnType<typeof useIntakeDay>

/** Loading and error text, else the overdue, expected and accepted sections of the picked day. */
function IntakeDaySections({ day, search, onAccept }: { day: IntakeDay; search: string; onAccept?: (row: IntakeTodayRow) => void }) {
  const { t } = useTranslation('workshop')
  if (day.isLoading) return <p className="text-sm text-muted-foreground">{t('intakeDashboard.today.loading')}</p>
  if (day.isError) return <p role="alert" className="text-sm text-destructive">{t('intakeDashboard.today.loadError')}</p>
  const searching = search.trim() !== ''
  const suffix = day.isToday ? '' : 'Day'
  return (
    <>
      <IntakeTodaySection title={t('intakeDashboard.today.overdueTitle')} rows={day.overdue} emptyText="" hideWhenEmpty showDate onAccept={onAccept} />
      <IntakeTodaySection title={t(`intakeDashboard.today.expectedTitle${suffix}`)} rows={day.rows.filter((row) => row.state !== 'accepted')} emptyText={t('intakeDashboard.today.expectedEmpty')} hideWhenEmpty={searching} onAccept={onAccept} />
      <IntakeTodaySection title={t(`intakeDashboard.today.acceptedTitle${suffix}`)} rows={day.accepted} emptyText={t('intakeDashboard.today.acceptedEmpty')} hideWhenEmpty={searching} />
      {day.truncated ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {t('intakeDashboard.today.truncated')}
          <Link to={APP_ROUTE_PATHS.workshopOrders} className="inline-flex min-h-11 items-center underline">
            {t('intakeDashboard.today.allOrders')}
          </Link>
        </p>
      ) : null}
    </>
  )
}

function IntakeTodayListBody({ search, canAccept }: { search: string; canAccept: boolean }) {
  const [accepting, setAccepting] = useState<IntakeTodayRow | null>(null)
  const day = useIntakeDay(search)
  return (
    <div className="space-y-6">
      <IntakeDayPicker date={day.date} isToday={day.isToday} onChange={day.setPickedDate} />
      <IntakeDaySections day={day} search={search} onAccept={canAccept ? setAccepting : undefined} />
      {accepting && accepting.customerId && (
        <WorkshopOrderIntakeDialog
          open
          onOpenChange={(open: boolean) => !open && setAccepting(null)}
          initialVehicleId={accepting.vehicleId}
          scheduledOrderId={accepting.orderId}
          offerCheckIn
        />
      )}
    </div>
  )
}
