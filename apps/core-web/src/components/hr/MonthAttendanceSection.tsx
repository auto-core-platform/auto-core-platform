import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'

import { MonthHints } from '@/components/hr/AttendanceHints'
import { HomeSiteFilter } from '@/components/hr/HomeSiteFilter'
import { useHomeSiteRows } from '@/components/hr/useHomeSiteFilter'
import { useAttendanceHints } from '@/api/hr-attendance-rules'
import { useHrAttendance, useHrAttendanceCalendar, useHrAttendanceDayTotals } from '@/api/hr'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { MonthExportButtons } from '@/components/hr/MonthExportButtons'
import { useMonthExportLabels } from '@/components/hr/useMonthExportLabels'
import { Badge } from '@/components/ui/badge'
import { MonthDayList } from '@/components/hr/MonthDayList'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { MonthSwitcher } from '@/components/hr/MonthSwitcher'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { parseMonthParam } from '@/pages/hr/leave-month-url-state'
import {
  buildMonthRows,
  formatHoursMinutes,
  monthRange,
  sortMonthRows,
  withConfiguredShortBreaks,
  type MonthEmployeeRow,
} from '@/pages/hr/month-attendance'
import {
  absenceTypeText,
  closedDays,
  dayHints,
  type MonthExportLabels,
} from '@/pages/hr/month-attendance-export'
import { useExpandedEmployee, useSearchParamValue } from '@/pages/hr/clock-url-state'
import { ShortBreakDays } from '@/components/hr/ShortBreakDays'

type MonthAttendanceSectionProps = {
  today: string
  timezone: string
  /** Active employees: each gets a row, also without entries. */
  employeeNames: ReadonlyMap<string, string>
  /** Everyone, former employees included, to name their rows. */
  knownNames: ReadonlyMap<string, string>
  /** Jumps to the day view of one person; left out for readers without a day view, whose days are not clickable. */
  onOpenDay?: (employeeId: string, day: string) => void
}

/** Reads the expanded row itself, so toggling keeps the columns (and with them the focused button) mounted. */
function EmployeeToggle({ employeeId, name }: { employeeId: string; name: string }) {
  const [expandedId, toggle] = useExpandedEmployee()
  const expanded = expandedId === employeeId
  return (
    <Button type='button' variant='link' className='h-auto min-h-11 gap-1 p-0' data-action-exempt='ui-state' aria-expanded={expanded} onClick={() => toggle(employeeId)}>
      <ChevronDown aria-hidden='true' className={expanded ? 'rotate-180' : undefined} />
      {name}
    </Button>
  )
}

function RunningBadge({ running }: { running: boolean }) {
  const { t } = useTranslation('hr')
  return running ? (
    <Badge variant='secondary' data-testid='month-running'>{t('clock.month.csv.running')}</Badge>
  ) : null
}

/** Days per absence type, e.g. `Urlaub 2, Krankenstand 1`. */
function absenceSummary(row: MonthEmployeeRow, labels: MonthExportLabels): string {
  const counts = new Map<string, number>()
  for (const day of row.days.filter((d) => d.absences.some((absence) => absence.minutes !== 0))) {
    const type = absenceTypeText(day, labels)
    counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return [...counts].map(([type, days]) => `${type} ${days}`).join(', ')
}

type MonthColumnOptions = {
  t: TFunction<'hr'>
  labels: MonthExportLabels
  today: string
}

/** Absences, night hours and day hints (AUT-3015). */
function payrollColumns({ t, labels, today }: MonthColumnOptions): ColumnDef<MonthEmployeeRow>[] {
  const nightOf = (row: MonthEmployeeRow) => closedDays(row).reduce((sum, day) => sum + day.nightMinutes, 0)
  const hintedDays = (row: MonthEmployeeRow) => row.days.filter((day) => dayHints(day, today, labels).length > 0).length
  const column = (id: string, label: string, value: (row: MonthEmployeeRow) => string | number): ColumnDef<MonthEmployeeRow> => ({
    id,
    accessorFn: value,
    enableSorting: false,
    meta: { label, mobile: 'additional' },
    header: ({ column }) => <DataTableColumnHeader column={column} title={label} />,
  })
  return [
    column('absences', t('clock.month.absences'), (row) => absenceSummary(row, labels) || '–'),
    column('hints', t('clock.month.hints'), hintedDays),
    column('nightMinutes', t('clock.month.night'), (row) => formatHoursMinutes(nightOf(row))),
  ]
}

/** Home site per row (AUT-3027), only for companies with more than one site. */
function siteColumns(t: TFunction<'hr'>, multiSite: boolean): ColumnDef<MonthEmployeeRow>[] {
  if (!multiSite) return []
  const label = t('clock.site.label')
  return [{
    id: 'site',
    accessorFn: (row) => row.siteName || t('clock.site.none'),
    enableSorting: false,
    meta: { label, mobile: 'details' },
    header: ({ column }) => <DataTableColumnHeader column={column} title={label} />,
  }]
}

function useMonthColumns({ t, labels, today, linked, multiSite }: MonthColumnOptions & { linked: boolean; multiSite: boolean }) {
  return useMemo<ColumnDef<MonthEmployeeRow>[]>(() => {
    const minutes = (key: 'workMinutes' | 'pauseMinutes' | 'doctorMinutes', label: string, mobile?: 'subtitle' | 'details'): ColumnDef<MonthEmployeeRow> => ({
      id: key,
      accessorFn: (row) => formatHoursMinutes(row[key]),
      meta: { label, mobile },
      header: ({ column }) => <DataTableColumnHeader column={column} title={label} />,
      cell: ({ row }) => <span className='font-mono text-sm tabular-nums'>{formatHoursMinutes(row.original[key])}</span>,
    })
    const count = (key: 'workDays' | 'autoClosedCount' | 'correctionCount', label: string): ColumnDef<MonthEmployeeRow> => ({
      id: key,
      accessorFn: (row) => row[key],
      meta: { label, mobile: 'details' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={label} />,
    })
    return [
      {
        id: 'name',
        accessorKey: 'name',
        meta: { label: t('clock.columns.employee'), mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.employee')} />,
        cell: ({ row }) => (
          <span className='inline-flex flex-wrap items-center gap-2'>
            <EmployeeToggle employeeId={row.original.employeeId} name={row.original.name} />
            <RunningBadge running={row.original.running} />
          </span>
        ),
      },
      ...siteColumns(t, multiSite),
      minutes('workMinutes', t('clock.summary.work'), 'subtitle'),
      // Next to the name, so absences are visible without scrolling the table.
      ...payrollColumns({ t, labels, today }),
      minutes('pauseMinutes', t('clock.summary.pause'), 'details'),
      {
        id: 'shortBreakDays',
        accessorFn: (row) => row.shortBreakDays.length,
        meta: { label: t('clock.month.shortBreakDays'), mobile: 'additional' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.month.shortBreakDays')} />,
        cell: ({ row }) => <ShortBreakDays employeeId={row.original.employeeId} name={row.original.name} days={row.original.shortBreakDays} linked={linked} />,
      },
      minutes('doctorMinutes', t('clock.summary.doctor'), 'details'),
      count('workDays', t('clock.month.workDays')),
      {
        id: 'incompleteDays',
        accessorFn: (row) => row.incompleteDays,
        meta: { label: t('clock.month.incompleteDays'), mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.month.incompleteDays')} />,
        cell: ({ row }) =>
          row.original.incompleteDays > 0 ? (
            <span data-testid='month-incomplete'>
              <Badge variant='destructive'>{row.original.incompleteDays}</Badge>
            </span>
          ) : (
            <span className='text-muted-foreground'>0</span>
          ),
      },
      count('autoClosedCount', t('clock.month.autoClosed')),
      count('correctionCount', t('clock.month.corrections')),
    ]
  }, [t, labels, today, linked, multiSite])
}

function daysOfMonth(from: string, to: string): string[] {
  const length = Number(to.slice(8))
  return Array.from({ length }, (_, index) => `${from.slice(0, 8)}${String(index + 1).padStart(2, '0')}`)
}

/** Events (times, review flags), server day totals (minutes) and calendar (absences, holidays) of the month, loaded together. */
function useMonthData(from: string, to: string) {
  const eventsQuery = useHrAttendance(from, to)
  const totalsQuery = useHrAttendanceDayTotals(from, to)
  const calendarQuery = useHrAttendanceCalendar(from, to)
  return {
    events: eventsQuery.data ?? [],
    totals: totalsQuery.data ?? [],
    calendar: calendarQuery.data ?? [],
    isLoading: eventsQuery.isLoading || totalsQuery.isLoading || calendarQuery.isLoading,
    error: eventsQuery.error ?? totalsQuery.error ?? calendarQuery.error,
  }
}

type MonthRowsOptions = Pick<MonthAttendanceSectionProps, 'timezone' | 'employeeNames' | 'knownNames'> & {
  from: string
  to: string
  unknownName: string
  sortField: Parameters<typeof sortMonthRows>[1]
  sortDirection: Parameters<typeof sortMonthRows>[2]
}

/** The sorted rows of the month and the working time hints they are marked with. */
function useMonthRows({ from, to, timezone, employeeNames, knownNames, unknownName, sortField, sortDirection }: MonthRowsOptions) {
  const { events, totals, calendar, isLoading, error } = useMonthData(from, to)
  const { data: hints } = useAttendanceHints({ from, to })
  const rows = useMemo(
    () => sortMonthRows(
      withConfiguredShortBreaks(buildMonthRows(events, employeeNames, timezone, totals, { known: knownNames, unknown: unknownName, calendar, monthDays: daysOfMonth(from, to) }), hints),
      sortField,
      sortDirection,
    ),
    [events, employeeNames, timezone, totals, calendar, from, to, knownNames, unknownName, hints, sortField, sortDirection],
  )
  return { rows, hints, isLoading, error }
}

/** Month overview for payroll: one row per employee with totals, absences and incomplete days, expandable to its days; the daily CSV has every shift. */
export function MonthAttendanceSection({ today, timezone, employeeNames, knownNames, onOpenDay }: MonthAttendanceSectionProps) {
  const { t } = useTranslation('hr')
  const currentMonth = today.slice(0, 7)
  const [monthParam, setMonth] = useSearchParamValue('month')
  const month = parseMonthParam(monthParam) ?? currentMonth
  const { from, to } = monthRange(month)
  const { labels } = useMonthExportLabels()
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })
  const { rows, hints, isLoading, error } = useMonthRows({
    from,
    to,
    timezone,
    employeeNames,
    knownNames,
    unknownName: t('clock.month.unknownEmployee'),
    sortField: queryParams.sortField,
    sortDirection: queryParams.sortDirection,
  })
  // The home site counts on the last day of the month, in the running month today.
  const { filter: site, siteRows, loading } = useHomeSiteRows(rows, [to, today].sort()[0], isLoading)
  const [expandedId] = useExpandedEmployee()
  const columns = useMonthColumns({ t, labels, today, linked: Boolean(onOpenDay), multiSite: site.multiSite })
  const rowBehaviour = {
    renderRowDetail: (row: MonthEmployeeRow) =>
      row.employeeId === expandedId ? <MonthDayList row={row} today={today} onOpenDay={onOpenDay} /> : null,
  }
  const pageCount = Math.max(1, Math.ceil(siteRows.length / queryParams.pageSize))
  const pagedRows = siteRows.slice((Math.min(queryParams.page, pageCount) - 1) * queryParams.pageSize, Math.min(queryParams.page, pageCount) * queryParams.pageSize)

  return (
    <section className='space-y-4' aria-labelledby='month-attendance-heading'>
      <div className='flex flex-col justify-between gap-4 rounded-lg border bg-card p-4 lg:flex-row lg:items-end'>
        <div>
          <div className='flex items-center gap-2'>
            <h2 id='month-attendance-heading' className='text-lg font-semibold'>{t('clock.month.title')}</h2>
            <InfoHint label={t('clock.month.hintLabel')}>{onOpenDay ? t('clock.month.info') : t('clock.month.infoReadOnly')}</InfoHint>
          </div>
        </div>
        <div className='flex flex-col gap-3 lg:items-end'>
          <MonthSwitcher month={month} currentMonth={currentMonth} onChange={setMonth} />
          <HomeSiteFilter filter={site} />
          {/* The files carry the tenant's break limit (AUT-3010) and the home sites, so they wait for both. */}
          <MonthExportButtons rows={siteRows} month={month} today={today} unavailable={isLoading || Boolean(error) || !hints || !site.ready} />
        </div>
      </div>

      {error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.toast.loadAttendanceFailed'))}</AlertDescription>
        </Alert>
      ) : (
        <DataTable
          columns={columns}
          data={pagedRows}
          rowBehaviour={rowBehaviour}
          pageCount={pageCount}
          isLoading={loading}
          hideSearch
          enableCsvExport={false}
          setPagination={setPagination}
          {...tableState}
          />
      )}

      {/* The hint list is for those who act on it; report readers get the break limits in the rows and files. */}
      {onOpenDay ? <MonthHints from={from} to={to} names={knownNames} include={site.includes} /> : null}
    </section>
  )
}
