import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'

import { useHrAttendance, useHrAttendanceDayTotals } from '@/api/hr'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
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
  buildMonthCsvRows,
  buildMonthRows,
  formatHoursMinutes,
  getMonthCsvFileName,
  sortMonthRows,
  type MonthEmployeeRow,
} from '@/pages/hr/month-attendance'
import { useSearchParamValue } from '@/pages/hr/clock-url-state'
import { ShortBreakDays } from '@/components/hr/ShortBreakDays'

type MonthAttendanceSectionProps = {
  today: string
  timezone: string
  /** Active employees: each gets a row, also without entries. */
  employeeNames: ReadonlyMap<string, string>
  /** Everyone, former employees included, to name their rows. */
  knownNames: ReadonlyMap<string, string>
  /** Jumps to the day view of one person; left out for readers without a day view, whose names are plain text. */
  onOpenDay?: (employeeId: string, day: string) => void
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

function RunningBadge({ running }: { running: boolean }) {
  const { t } = useTranslation('hr')
  return running ? (
    <Badge variant='secondary' data-testid='month-running'>{t('clock.month.csv.running')}</Badge>
  ) : null
}

function EmployeeName({ row, onOpenDay, firstDayOf }: {
  row: MonthEmployeeRow
  onOpenDay: MonthAttendanceSectionProps['onOpenDay']
  firstDayOf: (row: MonthEmployeeRow) => string
}) {
  return (
    <span className='inline-flex flex-wrap items-center gap-2'>
      {onOpenDay ? (
        <Button type='button' variant='link' className='h-auto min-h-11 p-0' onClick={() => onOpenDay(row.employeeId, firstDayOf(row))}>
          {row.name}
        </Button>
      ) : (
        <span>{row.name}</span>
      )}
      <RunningBadge running={row.running} />
    </span>
  )
}

function useMonthColumns(t: TFunction<'hr'>, onOpenDay: MonthAttendanceSectionProps['onOpenDay'], firstDayOf: (row: MonthEmployeeRow) => string) {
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
        cell: ({ row }) => <EmployeeName row={row.original} onOpenDay={onOpenDay} firstDayOf={firstDayOf} />,
      },
      minutes('workMinutes', t('clock.summary.work'), 'subtitle'),
      minutes('pauseMinutes', t('clock.summary.pause'), 'details'),
      {
        id: 'shortBreakDays',
        accessorFn: (row) => row.shortBreakDays.length,
        meta: { label: t('clock.month.shortBreakDays'), mobile: 'additional' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.month.shortBreakDays')} />,
        cell: ({ row }) => <ShortBreakDays employeeId={row.original.employeeId} name={row.original.name} days={row.original.shortBreakDays} linked={Boolean(onOpenDay)} />,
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
  }, [t, onOpenDay, firstDayOf])
}

/** Events (times, review flags) and server day totals (minutes) of the month, loaded together. */
function useMonthData(from: string, to: string) {
  const eventsQuery = useHrAttendance(from, to)
  const totalsQuery = useHrAttendanceDayTotals(from, to)
  return {
    events: eventsQuery.data ?? [],
    totals: totalsQuery.data ?? [],
    isLoading: eventsQuery.isLoading || totalsQuery.isLoading,
    error: eventsQuery.error ?? totalsQuery.error,
  }
}

/** Month overview for payroll: one row per employee with work, break and doctor totals and incomplete days; CSV has every shift. */
export function MonthAttendanceSection({ today, timezone, employeeNames, knownNames, onOpenDay }: MonthAttendanceSectionProps) {
  const { t } = useTranslation('hr')
  const currentMonth = today.slice(0, 7)
  const [monthParam, setMonth] = useSearchParamValue('month')
  const month = parseMonthParam(monthParam) ?? currentMonth
  const { from, to } = monthRange(month)
  const { events, totals, isLoading, error } = useMonthData(from, to)
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })

  const unknownName = t('clock.month.unknownEmployee')

  const rows = useMemo(
    () => sortMonthRows(
      buildMonthRows(events, employeeNames, timezone, totals, { known: knownNames, unknown: unknownName }),
      queryParams.sortField,
      queryParams.sortDirection,
    ),
    [events, employeeNames, timezone, totals, knownNames, unknownName, queryParams.sortField, queryParams.sortDirection],
  )
  const firstDayOf = useMemo(() => (row: MonthEmployeeRow) => row.days.find((d) => d.incomplete)?.day ?? row.days[0]?.day ?? from, [from])
  const columns = useMonthColumns(t, onOpenDay, firstDayOf)
  const pageCount = Math.max(1, Math.ceil(rows.length / queryParams.pageSize))
  const pagedRows = rows.slice((Math.min(queryParams.page, pageCount) - 1) * queryParams.pageSize, Math.min(queryParams.page, pageCount) * queryParams.pageSize)

  const exportCsv = () => {
    const csv = serializeCsv(buildMonthCsvRows(rows, {
      header: [t('clock.columns.employee'), t('clock.columns.day'), t('clock.month.csv.in'), t('clock.month.csv.out'), t('clock.summary.work'), t('clock.summary.pause'), t('clock.summary.doctor'), t('clock.month.csv.status'), t('clock.month.csv.breakHint')],
      total: t('clock.month.csv.total'),
      incomplete: t('clock.month.csv.incomplete'),
      running: t('clock.month.csv.running'),
      shortBreak: (pause) => t('clock.summary.breakMissing', { pause }),
    }))
    downloadCsv(csv, getMonthCsvFileName(month))
  }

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
          <Button type='button' variant='outline' className='min-h-11' disabled={isLoading || rows.every((row) => row.days.length === 0)} onClick={exportCsv} data-testid='month-attendance-export'>
            <Download aria-hidden='true' />
            {t('clock.month.export')}
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.toast.loadAttendanceFailed'))}</AlertDescription>
        </Alert>
      ) : null}

      {error ? null : <DataTable
        columns={columns}
        data={pagedRows}
        pageCount={pageCount}
        isLoading={isLoading}
        hideSearch
        enableCsvExport={false}
        setPagination={setPagination}
        {...tableState}
      />}
    </section>
  )
}
