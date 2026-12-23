import { useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'

import { useEmployees } from '@/api/employees'
import { useHrAttendance, useHrAttendanceCalendar, useHrAttendanceDayTotals } from '@/api/hr'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { MonthDaysDialog } from '@/components/hr/MonthDaysDialog'
import { useMonthExportLabels } from '@/components/hr/useMonthExportLabels'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { getErrorMessage } from '@/lib/error-utils'
import { formatMonthYear } from '@/lib/format'
import { parseMonthParam, shiftMonth } from '@/pages/hr/leave-month-url-state'
import {
  buildMonthRows,
  formatHoursMinutes,
  hasRecord,
  sortMonthRows,
  type MonthEmployeeRow,
} from '@/pages/hr/month-attendance'
import {
  absenceTypeText,
  buildMonthDayCsvRows,
  buildMonthTotalCsvRows,
  dayHints,
  getMonthCsvFileName,
  getMonthTotalsCsvFileName,
  type MonthExportLabels,
} from '@/pages/hr/month-attendance-export'
import { useSearchParamValue } from '@/pages/hr/clock-url-state'

type MonthAttendanceSectionProps = {
  today: string
  timezone: string
  employeeNames: ReadonlyMap<string, string>
  onOpenDay: (employeeId: string, day: string) => void
}

function monthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

function monthLabel(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return formatMonthYear(new Date(Date.UTC(year, monthNumber - 1, 1)), 'UTC')
}

function MonthSwitcher({ month, currentMonth, onChange }: { month: string; currentMonth: string; onChange: (month: string) => void }) {
  const { t } = useTranslation('common')
  const previousMonth = shiftMonth(currentMonth, -1)
  return (
    <div role='group' aria-label={t('period.quickSelect')} className='flex flex-wrap items-center gap-2'>
      <Button type='button' variant='outline' size='icon' className='min-h-11 min-w-11' aria-label={t('period.previousMonthShift')} onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft />
      </Button>
      <span className='min-w-32 text-center text-sm font-medium' data-testid='month-attendance-label'>{monthLabel(month)}</span>
      <Button type='button' variant='outline' size='icon' className='min-h-11 min-w-11' aria-label={t('period.nextMonthShift')} onClick={() => onChange(shiftMonth(month, 1))}>
        <ChevronRight />
      </Button>
      <Button type='button' size='sm' className='min-h-11' variant={month === previousMonth ? 'default' : 'outline'} aria-pressed={month === previousMonth} onClick={() => onChange(previousMonth)}>
        {t('period.presets.previousMonth')}
      </Button>
      <Button type='button' size='sm' className='min-h-11' variant={month === currentMonth ? 'default' : 'outline'} aria-pressed={month === currentMonth} onClick={() => onChange(currentMonth)}>
        {t('period.presets.currentMonth')}
      </Button>
    </div>
  )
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
  onOpenDay: MonthAttendanceSectionProps['onOpenDay']
  onShowDays: (employeeId: string) => void
  firstDayOf: (row: MonthEmployeeRow) => string
}

/** Absences, night hours, day hints and the way into the day list (AUT-3015). */
function payrollColumns({ t, labels, today, onShowDays }: Pick<MonthColumnOptions, 't' | 'labels' | 'today' | 'onShowDays'>): ColumnDef<MonthEmployeeRow>[] {
  const nightOf = (row: MonthEmployeeRow) => row.days.reduce((sum, day) => sum + day.nightMinutes, 0)
  const hintedDays = (row: MonthEmployeeRow) => row.days.filter((day) => dayHints(day, today, labels).length > 0).length
  const column = (id: string, label: string, value: (row: MonthEmployeeRow) => string | number): ColumnDef<MonthEmployeeRow> => ({
    id,
    accessorFn: value,
    enableSorting: false,
    meta: { label, mobile: 'details' },
    header: ({ column }) => <DataTableColumnHeader column={column} title={label} />,
  })
  return [
    column('absences', t('clock.month.absences'), (row) => absenceSummary(row, labels) || '–'),
    {
      id: 'days',
      enableSorting: false,
      meta: { label: t('clock.month.days'), mobile: 'trailing' },
      header: () => t('clock.month.days'),
      cell: ({ row }) => (
        <Button type='button' variant='outline' size='sm' className='min-h-11' aria-label={t('clock.month.showDays', { name: row.original.name })} onClick={() => onShowDays(row.original.employeeId)} data-action-exempt='ui-state'>
          {t('clock.month.days')}
        </Button>
      ),
    },
    column('hints', t('clock.month.hints'), hintedDays),
    column('nightMinutes', t('clock.month.night'), (row) => formatHoursMinutes(nightOf(row))),
  ]
}

function useMonthColumns({ t, labels, today, onOpenDay, onShowDays, firstDayOf }: MonthColumnOptions) {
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
          <Button type='button' variant='link' className='h-auto min-h-11 p-0' onClick={() => onOpenDay(row.original.employeeId, firstDayOf(row.original))}>
            {row.original.name}
          </Button>
        ),
      },
      minutes('workMinutes', t('clock.summary.work'), 'subtitle'),
      // Next to the name, so absences and the day list are visible without scrolling the table.
      ...payrollColumns({ t, labels, today, onShowDays }),
      minutes('pauseMinutes', t('clock.summary.pause'), 'details'),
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
  }, [t, labels, today, onOpenDay, onShowDays, firstDayOf])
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

/** The two payroll files: one line per person and day, and the month totals per person (AUT-3015). */
function MonthExportButtons({ rows, month, today, unavailable }: { rows: MonthEmployeeRow[]; month: string; today: string; unavailable: boolean }) {
  const { t } = useTranslation('hr')
  const { labels, dayHeader, totalsHeader } = useMonthExportLabels()
  const disabled = unavailable || !rows.some((row) => row.days.some(hasRecord))
  return (
    <div className='flex flex-wrap gap-2'>
      <Button type='button' variant='outline' className='min-h-11' disabled={disabled} onClick={() => downloadCsv(serializeCsv(buildMonthDayCsvRows(rows, dayHeader, today, labels)), getMonthCsvFileName(month))} data-testid='month-attendance-export'>
        <Download aria-hidden='true' />
        {t('clock.month.export')}
      </Button>
      <Button type='button' variant='outline' className='min-h-11' disabled={disabled} onClick={() => downloadCsv(serializeCsv(buildMonthTotalCsvRows(rows, totalsHeader)), getMonthTotalsCsvFileName(month))} data-testid='month-attendance-export-totals'>
        <Download aria-hidden='true' />
        {t('clock.month.exportTotals')}
      </Button>
    </div>
  )
}

/** Month overview for payroll: one row per employee with work, break and doctor totals, absences and incomplete days. */
export function MonthAttendanceSection({ today, timezone, employeeNames, onOpenDay }: MonthAttendanceSectionProps) {
  const { t } = useTranslation('hr')
  const currentMonth = today.slice(0, 7)
  const [monthParam, setMonth] = useSearchParamValue('month')
  const month = parseMonthParam(monthParam) ?? currentMonth
  const { from, to } = monthRange(month)
  const { events, totals, calendar, isLoading, error } = useMonthData(from, to)
  const { labels } = useMonthExportLabels()
  const [daysOf, setDaysOf] = useState<string | null>(null)
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })

  const { data: allEmployees } = useEmployees({ includeInactive: true, fetchAll: true })
  const knownNames = useMemo(() => new Map((allEmployees?.data ?? []).map((employee) => [employee.id, employee.name])), [allEmployees])
  const unknownName = t('clock.month.unknownEmployee')

  const rows = useMemo(
    () => sortMonthRows(
      buildMonthRows(events, employeeNames, timezone, totals, { known: knownNames, unknown: unknownName, calendar, monthDays: daysOfMonth(from, to) }),
      queryParams.sortField,
      queryParams.sortDirection,
    ),
    [events, employeeNames, timezone, totals, calendar, from, to, knownNames, unknownName, queryParams.sortField, queryParams.sortDirection],
  )
  const firstDayOf = useMemo(() => (row: MonthEmployeeRow) => row.days.find((d) => d.incomplete)?.day ?? row.days.find(hasRecord)?.day ?? from, [from])
  const columns = useMonthColumns({ t, labels, today, onOpenDay, onShowDays: setDaysOf, firstDayOf })
  const pageCount = Math.max(1, Math.ceil(rows.length / queryParams.pageSize))
  const pagedRows = rows.slice((Math.min(queryParams.page, pageCount) - 1) * queryParams.pageSize, Math.min(queryParams.page, pageCount) * queryParams.pageSize)

  return (
    <section className='space-y-4' aria-labelledby='month-attendance-heading'>
      <div className='flex flex-col justify-between gap-4 rounded-lg border bg-card p-4 lg:flex-row lg:items-end'>
        <div>
          <div className='flex items-center gap-2'>
            <h2 id='month-attendance-heading' className='text-lg font-semibold'>{t('clock.month.title')}</h2>
            <InfoHint label={t('clock.month.hintLabel')}>{t('clock.month.info')}</InfoHint>
          </div>
        </div>
        <div className='flex flex-col gap-3 lg:items-end'>
          <MonthSwitcher month={month} currentMonth={currentMonth} onChange={setMonth} />
          <MonthExportButtons rows={rows} month={month} today={today} unavailable={isLoading || Boolean(error)} />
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
          pageCount={pageCount}
          isLoading={isLoading}
          hideSearch
          enableCsvExport={false}
          setPagination={setPagination}
          {...tableState}
          />
      )}
      <MonthDaysDialog row={rows.find((row) => row.employeeId === daysOf) ?? null} today={today} onClose={() => setDaysOf(null)} />
    </section>
  )
}
