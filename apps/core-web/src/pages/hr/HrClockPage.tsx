import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { buildActiveStaff, buildDayStaff } from './clock-staff'
import { resolveEmployeeParam, useSearchParamValue, useDaySelection, useAttendanceView } from './clock-url-state'
import type { UseQueryResult } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { parseISO } from 'date-fns'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import type { components } from '@/api/generated/openapi'
import { can } from '@/access/access'
import { canManageAttendanceRules } from '@/access/legacy-roles'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import {
  type AttendanceEvent,
  type HrApiError,
  type HrClockResponse,
  type HrMeResponse,
  useHrAttendance,
  useHrAttendanceDayTotals,
  useHrAttendanceSummary,
  useHrEmployeeClock,
  useHrMe,
  useHrMeClock,
  usePunchClock,
  usePunchEmployeeClock,
} from '@/api/hr'
import { useEmployees } from '@/api/employees'
import { canReadEmployees } from '@/features/actions/action-role-predicates'
import { AddEntryButton, EntryRowActions } from '@/components/hr/AttendanceEntryActions'
import { AttendanceEntryDialog, type AttendanceEntryTarget } from '@/components/hr/AttendanceEntryDialog'
import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { AddBreakButton } from '@/components/hr/AddBreakButton'
import { isAttendanceReportOnly, ReportReaderClockPage } from '@/components/hr/AttendanceReportView'
import { AttendanceDaySummary } from '@/components/hr/AttendanceDaySummary'
import { DayHints } from '@/components/hr/AttendanceHints'
import { AttendanceRulesSettings } from '@/components/hr/AttendanceRulesSettings'
import { useAttendanceHints } from '@/api/hr-attendance-rules'
import { configuredBreakHint } from '@/components/hr/configured-break-hint'
import { AttendanceChangeNote, OwnAttendanceChanges } from '@/components/hr/AttendanceChange'
import { usePunchConfirmation } from '@/components/hr/usePunchConfirmation'
import { useHistoryReveal } from '@/components/hr/useHistoryReveal'
import { AutoClosedReviewPanel } from '@/components/hr/AutoClosedReviewPanel'
import { shiftReviewNotes } from '@/components/hr/shift-review'
import { ClockEmployeeSelect } from '@/components/hr/ClockEmployeeSelect'
import { AttendanceViewSwitch } from '@/components/hr/AttendanceViewSwitch'
import { MonthAttendanceSection } from '@/components/hr/MonthAttendanceSection'
import { MyAttendanceSection } from '@/components/hr/MyAttendanceSection'
import { MyAttendanceRequests } from '@/components/hr/MyAttendanceRequests'
import { PendingAttendanceRequests } from '@/components/hr/PendingAttendanceRequests'
import { TeamAttendanceOverview } from '@/components/hr/TeamAttendanceOverview'
import { useHomeSiteFilter } from '@/components/hr/useHomeSiteFilter'
import { DataTable } from '@/components/data-table/DataTable'
import { getAttendanceCsvFileName } from './attendance-csv-file-name'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'
import { DayStepper } from '@/components/ui/day-stepper'
import { Skeleton } from '@/components/ui/skeleton'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import {
  formatLocalDateInZone,
  formatTimeInZone,
  resolvedSystemTimeZone,
} from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatAttendanceEventType, formatAttendanceSource } from '@/lib/i18n/enum-labels'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { staleStateMessage } from './clock-stale-state'
import { getPunchErrorMessage } from '@/components/hr/punch-error'

type AttendanceEventType = components['schemas']['AttendanceEventType']

type EmployeeOption = {
  id: string
  name: string
  isActive: boolean
}

type AttendanceTableRow = {
  id: string
  employee: string
  day: string
  site: string
  time: string
  event: AttendanceEventType
  source: AttendanceEvent['source']
  note: string
  record: AttendanceEvent
}

function formatTenantLocalDate(date: Date, timezone: string): string {
  return formatLocalDateInZone(date, timezone)
}

function formatEventTime(timestamp: string, timezone: string): string {
  return formatTimeInZone(timestamp, timezone) ?? '—'
}

function getEventDay(timestamp: string, timezone: string): string | null {
  const parsed = new Date(timestamp)
  if (Number.isNaN(parsed.getTime())) return null

  return formatTenantLocalDate(parsed, timezone)
}

function getTenantLocalToday(events: readonly AttendanceEvent[], timezone: string): string {
  const eventDay = events.map((event) => getEventDay(event.occurredAt, timezone)).find(Boolean)
  return eventDay ?? formatTenantLocalDate(new Date(), timezone)
}

function compareEvents(left: AttendanceEvent, right: AttendanceEvent): number {
  return parseISO(left.occurredAt).getTime() - parseISO(right.occurredAt).getTime()
}

function MissingEmployeeState({ t }: { t: TFunction<'hr'> }) {
  const access = useAccess()
  return (
    <Alert>
      <AlertTitle>{t('clock.missingEmployee.title')}</AlertTitle>
      <AlertDescription className='flex flex-col items-start gap-2'>
        <span>{t('clock.missingEmployee.description')}</span>
        {canReadEmployees(access) ? (
          <Link className='font-medium underline underline-offset-4' to='/hr/employees'>
            {t('clock.missingEmployee.link')}
          </Link>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

function ClockPageSkeleton() {
  return (
    <div className='space-y-4' data-testid='hr-clock-skeleton'>
      <Skeleton className='h-24 w-full' />
      <Skeleton className='h-48 w-full' />
    </div>
  )
}

function TodayTimeline({ events, timezone, t }: { events: readonly AttendanceEvent[]; timezone: string; t: TFunction<'hr'> }) {
  const orderedEvents = useMemo(() => [...events].sort(compareEvents), [events])

  if (orderedEvents.length === 0) {
    return (
      <Empty className='p-4 md:p-4'>
        <EmptyDescription>{t('clock.noEventsToday')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <ol className='space-y-3'>
      {orderedEvents.map((event) => (
        <li key={event.id} className='flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-card px-4 py-3'>
          <time className='w-14 font-mono text-sm text-muted-foreground' dateTime={event.occurredAt}>
            {formatEventTime(event.occurredAt, timezone)}
          </time>
          <span data-timeline-label>
            <StatusBadge status={event.type} label={formatAttendanceEventType(event.type)} />
          </span>
          <span className='text-sm text-muted-foreground'>{formatAttendanceSource(event.source)}</span>
          <AttendanceChangeNote event={event} timezone={timezone} t={t} withReason />
        </li>
      ))}
    </ol>
  )
}

type ManagerAttendanceSectionProps = {
  selectedEmployeeId: string
  today: string
  timezone: string
  /** Names of everyone who can be shown, former employees included. */
  employeeNames: ReadonlyMap<string, string>
  inactiveIds: ReadonlySet<string>
  onSelectEmployee: (employeeId: string) => void
}

function EventNote({ row, reviewLabel, timezone, t }: { row: AttendanceTableRow; reviewLabel: string | undefined; timezone: string; t: TFunction<'hr'> }) {
  const { record } = row
  return (
    <span className='flex flex-col gap-1 text-muted-foreground'>
      <span>{row.note || i18n.t('common:placeholders.missing')}</span>
      {record.voided ? (
        <span data-testid='attendance-voided' className='text-destructive'>
          {t('clock.voided')}{record.voidReason ? `: ${record.voidReason}` : ''}
        </span>
      ) : null}
      {reviewLabel ? (
        <span data-testid='attendance-needs-review' className='font-medium text-foreground'>
          {reviewLabel}
        </span>
      ) : null}
      <AttendanceChangeNote event={record} timezone={timezone} t={t} />
    </span>
  )
}

function SelectedDaySummary({ day, employeeId, timezone, t, onAction }: { day: string; employeeId: string; timezone: string; t: TFunction<'hr'>; onAction: (target: AttendanceEntryTarget) => void }) {
  const { data, error } = useHrAttendanceSummary(day, employeeId)
  const hints = useAttendanceHints({ from: day, to: day, employeeId }, { enabled: Boolean(employeeId), running: Boolean(data?.runningSince) })
  const addBreak = useCallback(() => onAction({ mode: 'add', employeeId, day, type: 'PAUSE' }), [onAction, employeeId, day])
  return (
    <>
      <AttendanceDaySummary summary={data} timezone={timezone} t={t} configuredBreakHint={configuredBreakHint(hints, day)} breakAction={<AddBreakButton onAddBreak={addBreak} />} />
      <DayHints data={hints.data} error={hints.error} />
      {error ? (
        <p className='text-sm text-muted-foreground' data-testid='summary-unavailable'>{t('clock.summary.unavailable')}</p>
      ) : null}
    </>
  )
}

function AttendanceDetailHeading({ t, name }: { t: TFunction<'hr'>; name: string | undefined }) {
  return <h3 className='text-base font-semibold'>{name ? `${t('clock.team.detailTitle')}: ${name}` : t('clock.team.detailTitle')}</h3>
}

type TableQuery = ReturnType<typeof useDataTableQuery>

/** Search, sort and pagination of the loaded rows; steps back when the current page no longer exists. */
function useAttendanceTablePage(
  rows: readonly AttendanceTableRow[],
  queryParams: TableQuery['queryParams'],
  setPagination: TableQuery['setPagination'],
) {
  const filteredRows = useMemo(() => {
    const search = queryParams.search?.trim().toLowerCase() ?? ''
    if (!search) return rows

    return rows.filter((row) =>
      [row.employee, row.day, row.time, formatAttendanceEventType(row.event), row.event, formatAttendanceSource(row.source), row.note]
        .some((value) => value.toLowerCase().includes(search)),
    )
  }, [rows, queryParams.search])

  const sortedRows = useMemo(() => {
    if (!queryParams.sortField) return filteredRows
    const direction = queryParams.sortDirection === 'desc' ? -1 : 1

    return [...filteredRows].sort((left, right) => {
      const leftValue = String(left[queryParams.sortField as keyof AttendanceTableRow] ?? '')
      const rightValue = String(right[queryParams.sortField as keyof AttendanceTableRow] ?? '')
      return direction * leftValue.localeCompare(rightValue, undefined, { numeric: true })
    })
  }, [filteredRows, queryParams.sortDirection, queryParams.sortField])

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / queryParams.pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)
  const pageStart = (currentPage - 1) * queryParams.pageSize
  const pagedRows = sortedRows.slice(pageStart, pageStart + queryParams.pageSize)

  useEffect(() => {
    if (queryParams.page <= pageCount) return
    setPagination((previous) => ({ ...previous, pageIndex: pageCount - 1 }))
  }, [pageCount, queryParams.page, setPagination])

  return { pagedRows, pageCount }
}

function ManagerAttendanceHeader({ t, employeeId, day, onAction }: {
  t: TFunction<'hr'>
  employeeId: string
  day: string
  onAction: (target: AttendanceEntryTarget) => void
}) {
  const canBook = can(useAccess(), 'hr.attendance.punch')
  return (
    <div className='flex flex-col justify-between gap-4 rounded-lg border bg-card p-4 lg:flex-row lg:items-end'>
      <div>
        <div className='flex items-center gap-2'>
          <h2 id='team-attendance-heading' className='text-lg font-semibold'>{t('clock.teamAttendance')}</h2>
          <InfoHint label={t('clock.correctionsHintLabel')}>{t('clock.correctionsHint')}</InfoHint>
        </div>
      </div>
      {employeeId && canBook ? <AddEntryButton t={t} employeeId={employeeId} day={day} onAction={onAction} /> : null}
    </div>
  )
}

/** Entry list of the selected person for the selected day, with its own search, sort and pagination. */
function AttendanceDetailSection({
  t,
  employeeNames,
  selectedEmployeeId,
  selectedDay,
  timezone,
  dayEvents,
  isLoading,
  onAction,
}: {
  t: TFunction<'hr'>
  employeeNames: ReadonlyMap<string, string>
  selectedEmployeeId: string
  selectedDay: string
  timezone: string
  dayEvents: AttendanceEvent[]
  isLoading: boolean
  onAction: (target: AttendanceEntryTarget) => void
}) {
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })

  const { siteName, ready: sitesReady } = useHomeSiteFilter(selectedDay)

  const canBook = can(useAccess(), 'hr.attendance.punch')

  const attendanceRows = useMemo<AttendanceTableRow[]>(
    () => dayEvents.map((event) => ({
      id: event.id,
      employee: employeeNames.get(event.employeeId) ?? '',
      day: getEventDay(event.occurredAt, timezone) ?? selectedDay,
      site: siteName(event.employeeId),
      time: formatEventTime(event.occurredAt, timezone),
      event: event.type,
      source: event.source,
      note: event.note ?? '',
      record: event,
    })),
    [dayEvents, timezone, employeeNames, selectedDay, siteName],
  )

  const { pagedRows, pageCount } = useAttendanceTablePage(attendanceRows, queryParams, setPagination)
  const reviewNotes = useMemo(() => shiftReviewNotes(t, dayEvents), [t, dayEvents])

  const columns = useMemo<ColumnDef<AttendanceTableRow>[]>(
    () => [
      {
        accessorKey: 'employee',
        meta: { label: t('clock.columns.employee'), mobile: 'hidden', defaultHidden: true, alwaysExport: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.employee')} />,
      },
      {
        accessorKey: 'day',
        meta: { label: t('clock.columns.day'), mobile: 'hidden', defaultHidden: true, alwaysExport: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.day')} />,
        cell: ({ row }) => <span className='font-mono text-sm'>{row.original.day}</span>,
      },
      {
        accessorKey: 'time',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.time')} />,
        cell: ({ row }) => (
          <span className={row.original.record.voided ? 'font-mono text-sm line-through' : 'font-mono text-sm'}>
            {row.original.time}
          </span>
        ),
      },
      {
        accessorKey: 'event',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.event')} />,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.event}
            label={formatAttendanceEventType(row.original.event)}
          />
        ),
      },
      {
        accessorKey: 'source',
        meta: { mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.source')} />,
        cell: ({ row }) => <StatusBadge status={row.original.source} label={formatAttendanceSource(row.original.source)} />,
      },
      {
        accessorKey: 'note',
        meta: { mobile: 'details' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.columns.note')} />,
        cell: ({ row }) => <EventNote row={row.original} reviewLabel={reviewNotes.get(row.original.id)} timezone={timezone} t={t} />,
      },
      {
        accessorKey: 'site',
        meta: { label: t('clock.site.label'), mobile: 'hidden', defaultHidden: true, alwaysExport: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('clock.site.label')} />,
      },
      {
        id: 'actions',
        header: () => <span className='sr-only'>{t('clock.actions')}</span>,
        cell: ({ row }) => canBook ? <EntryRowActions t={t} record={row.original.record} dayEvents={dayEvents} onAction={onAction} /> : null,
      },
    ],
    [reviewNotes, t, timezone, dayEvents, onAction, canBook],
  )

  return (
    <>
      <AttendanceDetailHeading t={t} name={employeeNames.get(selectedEmployeeId)} />

      <DataTable
        columns={columns}
        data={pagedRows}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('clock.searchPlaceholder')}
        // The CSV names each home site, and an empty cell means "none": no export until the sites are there.
        enableCsvExport={sitesReady}
        csvFileName={getAttendanceCsvFileName(employeeNames.get(selectedEmployeeId), selectedDay)}
        setPagination={setPagination}
        {...tableState}
      />
    </>
  )
}

/** The day list, the totals and the summary change the height around the history while they load. */
function useDayLayoutLoading(day: string, employeeId: string): boolean {
  const { isLoading: totalsLoading } = useHrAttendanceDayTotals(day, day)
  const { isLoading: summaryLoading } = useHrAttendanceSummary(day, employeeId)
  return totalsLoading || summaryLoading
}

function ManagerAttendanceSection({
  t,

  selectedEmployeeId,
  today,
  timezone,
  employeeNames,
  inactiveIds,
  onSelectEmployee,
}: ManagerAttendanceSectionProps & { t: TFunction<'hr'> }) {
  const { selectedDay, setSelectedDay, selectEmployeeAndDay } = useDaySelection(today)
  const [entryTarget, setEntryTarget] = useState<AttendanceEntryTarget | null>(null)
  const { data: attendanceEvents = [], isLoading: isAttendanceLoading, error: attendanceError } =
    useHrAttendance(selectedDay, selectedDay)

  useEffect(() => {
    if (!attendanceError) return
    toast.error(getErrorMessage(attendanceError, t('clock.toast.loadAttendanceFailed')))
  }, [attendanceError, t])

  const dayLayoutLoading = useDayLayoutLoading(selectedDay, selectedEmployeeId)
  const { headingRef, historyRef, reveal } = useHistoryReveal({
    employeeId: selectedEmployeeId,
    day: selectedDay,
    ready: !isAttendanceLoading && !dayLayoutLoading,
  })
  const reviewEntry = (employeeId: string, day: string, eventId: string) => {
    selectEmployeeAndDay(employeeId, day)
    reveal({ employeeId, day, eventId })
  }
  const showHistory = (employeeId: string) => {
    onSelectEmployee(employeeId)
    reveal({ employeeId, day: selectedDay })
  }

  const inactiveSuffix = t('clock.inactiveSuffix')
  const dayStaff = useMemo(
    () => buildDayStaff(employeeNames, inactiveIds, attendanceEvents, selectedEmployeeId, inactiveSuffix),
    [employeeNames, inactiveIds, attendanceEvents, selectedEmployeeId, inactiveSuffix],
  )

  const selectedEmployeeEvents = useMemo(
    () => attendanceEvents.filter((event) => event.employeeId === selectedEmployeeId),
    [attendanceEvents, selectedEmployeeId],
  )

  return (
    <section className='space-y-4' aria-labelledby='team-attendance-heading'>
      <ManagerAttendanceHeader t={t} employeeId={selectedEmployeeId} day={selectedDay} onAction={setEntryTarget} />

      <AutoClosedReviewPanel
        today={today}
        timezone={timezone}
        employeeNames={employeeNames}
        onReview={reviewEntry}
      />

      <div className='space-y-1'>
        <label htmlFor='attendance-day' className='text-sm font-medium'>{t('clock.attendanceDay')}</label>
        <DayStepper id='attendance-day' value={selectedDay} today={today} onChange={setSelectedDay} />
      </div>

      {attendanceError ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(attendanceError, t('clock.toast.loadAttendanceFailed'))}</AlertDescription>
        </Alert>
      ) : null}

      <TeamAttendanceOverview
        day={selectedDay}
        today={today}
        timezone={timezone}
        employeeNames={dayStaff}
        events={attendanceEvents}
        isLoading={isAttendanceLoading}
        hasError={Boolean(attendanceError)}
        selectedEmployeeId={selectedEmployeeId}
        onSelectEmployee={showHistory}
      />

      {employeeNames.get(selectedEmployeeId) ? (
        <h3 ref={headingRef} tabIndex={-1} className='scroll-mt-16 text-base font-semibold' data-testid='attendance-employee-heading'>
          {t('clock.attendanceOf', { name: employeeNames.get(selectedEmployeeId) })}
        </h3>
      ) : null}

      <SelectedDaySummary day={selectedDay} employeeId={selectedEmployeeId} timezone={timezone} t={t} onAction={setEntryTarget} />

      <div ref={historyRef} className='space-y-4 [&_[data-review-target]]:scroll-mb-24 [&_[data-review-target]]:bg-primary/15'>
        <AttendanceDetailSection
          t={t}
          employeeNames={employeeNames}
          selectedEmployeeId={selectedEmployeeId}
          selectedDay={selectedDay}
          timezone={timezone}
          dayEvents={selectedEmployeeEvents}
          isLoading={isAttendanceLoading}
          onAction={setEntryTarget}
        />
      </div>

      <AttendanceEntryDialog target={entryTarget} timezone={timezone} dayEvents={selectedEmployeeEvents} employeeNames={employeeNames} onRetarget={setEntryTarget} onClose={() => setEntryTarget(null)} />
    </section>
  )
}

type ManagerAttendanceViewProps = ManagerAttendanceSectionProps & {
  t: TFunction<'hr'>
  /** Shown instead of the day view while the requested person cannot be shown; the month view does not depend on it. */
  dayNotice: ReactNode
}

function ManagerAttendanceView({ dayNotice, ...props }: ManagerAttendanceViewProps) {
  const { view: requestedView, setView, openDay } = useAttendanceView()
  const showsRules = canManageAttendanceRules(useAuthSession().data?.activeRole)
  const view = requestedView === 'rules' && !showsRules ? 'day' : requestedView
  const activeStaff = useMemo(() => buildActiveStaff(props.employeeNames, props.inactiveIds), [props.employeeNames, props.inactiveIds])
  const hasDayView = Boolean(props.selectedEmployeeId) || props.employeeNames.size > 0
  const dayView = dayNotice ?? (hasDayView ? <ManagerAttendanceSection {...props} /> : null)
  return (
    <div className='space-y-4'>
      <PendingAttendanceRequests timezone={props.timezone} />
      <AttendanceViewSwitch view={view} onChange={setView} t={props.t} withRules={showsRules} />
      {view === 'month' ? (
        <MonthAttendanceSection today={props.today} timezone={props.timezone} employeeNames={activeStaff} knownNames={props.employeeNames} onOpenDay={openDay} />
      ) : view === 'rules' ? <AttendanceRulesSettings names={activeStaff} /> : dayView}
    </div>
  )
}

type ClockQuery = Pick<UseQueryResult<HrClockResponse, HrApiError>, 'data' | 'error' | 'isLoading' | 'isFetching'>
type MeQuery = Pick<UseQueryResult<HrMeResponse, HrApiError>, 'data' | 'error' | 'isLoading'>
type ClockView = 'missing' | 'loading' | 'error' | 'content'

function isClockUnavailable(query: ClockQuery): boolean {
  return query.isLoading || query.isFetching || Boolean(query.error) || !query.data
}

function buildEmployeeOptions(
  employees: readonly { id: string; name: string; isActive: boolean }[],
  me: HrMeResponse | undefined,
): EmployeeOption[] {
  const options = employees
    .map((employee) => ({ id: employee.id, name: employee.name, isActive: employee.isActive }))
    // Active employees first so the default selection and the top of the list stay unchanged.
    .sort((a, b) => Number(b.isActive) - Number(a.isActive))

  if (me && !options.some((employee) => employee.id === me.employee.id)) {
    options.unshift({ id: me.employee.id, name: me.employee.name, isActive: true })
  }

  return options
}

function resolveClockView(
  canManageAttendance: boolean,
  isMissingEmployee: boolean,
  meQuery: MeQuery,
  clockQuery: ClockQuery,
): ClockView {
  if (isMissingEmployee) return 'missing'
  if (canManageAttendance) return 'content'
  if (meQuery.isLoading || clockQuery.isLoading) return 'loading'
  if (meQuery.error || clockQuery.error || !meQuery.data || !clockQuery.data) return 'error'
  return 'content'
}

function useClockEmployeeOptions(me: HrMeResponse | undefined) {
  const { data: employeeResponse, isLoading: isEmployeesLoading, isError, error: employeesError } = useEmployees({
    includeInactive: true,
    ownSites: true,
    fetchAll: true,
    enabled: canReadEmployees(useAccess()),
  })
  const employees = employeeResponse?.data
  const employeeOptions = useMemo(() => buildEmployeeOptions(employees ?? [], me), [employees, me])

  return { employeeOptions, isEmployeesLoading, employeesError, optionsReady: !isEmployeesLoading && !isError }
}

/** Why the employee from the URL cannot be shown (yet); `null` when a person is selected or no id was given. */
type SelectionBlock = 'unknown' | 'loading' | 'error' | null

function resolveSelectionBlock(isMissing: boolean, isUnknown: boolean, isLoading: boolean): SelectionBlock {
  if (!isMissing) return null
  if (isUnknown) return 'unknown'
  return isLoading ? 'loading' : 'error'
}

function useSelectedEmployeeId(fallbackId: string, employeeOptions: readonly EmployeeOption[], optionsReady: boolean) {
  const [employeeParam, setSelectedEmployeeId] = useSearchParamValue('employee')
  const { id: selectedEmployeeId, unknown: isEmployeeUnknown } = resolveEmployeeParam(
    employeeParam,
    employeeOptions,
    fallbackId,
    optionsReady,
  )

  const isRequestedMissing = Boolean(employeeParam) && !selectedEmployeeId

  return { selectedEmployeeId, isEmployeeUnknown, isRequestedMissing, setSelectedEmployeeId }
}

function useSelectedEmployeeClock(
  selectedEmployeeId: string,
  meEmployeeId: string,
  ownClockQuery: ClockQuery,
) {
  const isSelfSelected = selectedEmployeeId === meEmployeeId
  const otherClockQuery = useHrEmployeeClock(
    selectedEmployeeId && !isSelfSelected ? selectedEmployeeId : null,
  )
  const selectedClockQuery = isSelfSelected && meEmployeeId ? ownClockQuery : otherClockQuery

  return {
    isSelfSelected,
    response: isSelfSelected ? ownClockQuery.data : otherClockQuery.data,
    state: selectedClockQuery.data?.state,
    timezone: selectedClockQuery.data?.timezone,
    unavailable: !selectedEmployeeId || isClockUnavailable(selectedClockQuery),
  }
}

function useEmployeeSelection(me: HrMeResponse | undefined, ownClockQuery: ClockQuery, hasNoOwnEmployee: boolean) {
  const meEmployeeId = me?.employee.id ?? ''
  const { employeeOptions, isEmployeesLoading, employeesError, optionsReady } = useClockEmployeeOptions(me)
  const { selectedEmployeeId, isEmployeeUnknown, isRequestedMissing, setSelectedEmployeeId } = useSelectedEmployeeId(
    // Another person is preselected only when the account is known to have no employee, never while or after /hr/me failed.
    meEmployeeId || (hasNoOwnEmployee ? employeeOptions[0]?.id ?? '' : ''),
    employeeOptions,
    optionsReady,
  )
  const selectedClock = useSelectedEmployeeClock(selectedEmployeeId, meEmployeeId, ownClockQuery)

  const selectedOption = employeeOptions.find((employee) => employee.id === selectedEmployeeId)

  return {
    employeeOptions,
    isEmployeesLoading,
    selectionBlock: resolveSelectionBlock(isRequestedMissing, isEmployeeUnknown, isEmployeesLoading),
    employeesError,
    selectedEmployeeId,
    inactiveIds: useMemo(() => new Set(employeeOptions.filter((employee) => !employee.isActive).map((employee) => employee.id)), [employeeOptions]),
    selectedEmployeeName: selectedOption?.name,
    isSelectedInactive: selectedOption?.isActive === false,
    setSelectedEmployeeId,
    ...selectedClock,
  }
}

type EmployeeSelection = ReturnType<typeof useEmployeeSelection>

function useLoadErrorToast(error: unknown, fallbackMessage: string) {
  useEffect(() => {
    if (!error || getErrorStatus(error) === 403) return
    toast.error(getErrorMessage(error, fallbackMessage))
  }, [error])
}

function useOwnClock(t: TFunction<'hr'>) {
  const access = useAccess()
  const meQuery = useHrMe()
  const clockQuery = useHrMeClock()
  const canManageAttendance = can(access, 'hr.attendance.read')
  const isMissingEmployee = !canManageAttendance && (
    getErrorStatus(meQuery.error) === 403 || getErrorStatus(clockQuery.error) === 403
  )

  useLoadErrorToast(meQuery.error, t('clock.toast.loadProfileFailed'))
  useLoadErrorToast(clockQuery.error, t('clock.toast.loadClockFailed'))

  return {
    me: meQuery.data,
    hasNoOwnEmployee: getErrorStatus(meQuery.error) === 403,
    clockQuery,
    canManageAttendance,
    view: resolveClockView(canManageAttendance, isMissingEmployee, meQuery, clockQuery),
    loadError: meQuery.error ?? clockQuery.error,
    todayEvents: clockQuery.data?.todayEvents ?? [],
    ownChanges: clockQuery.data?.ownChanges,
    todaySummary: clockQuery.data?.summary,
    hasOwnClock: Boolean(meQuery.data && clockQuery.data),
  }
}

function resolveClockTimezone(
  selectedClock: HrClockResponse | undefined,
  me: HrMeResponse | undefined,
): string {
  return selectedClock?.timezone ?? me?.timezone ?? resolvedSystemTimeZone()
}

function useClockPunchHandlers(t: TFunction<'hr'>, selection: EmployeeSelection) {
  const punchClockMutation = usePunchClock()
  const punchEmployeeMutation = usePunchEmployeeClock()
  const timezone = selection.timezone ?? resolvedSystemTimeZone()
  const confirmPunch = usePunchConfirmation(timezone)

  const handleSelfPunch = (type: AttendanceEventType) => {
    punchClockMutation.mutate(
      { type },
      {
        onSuccess: (response) => confirmPunch(response),
        onError: (error: HrApiError) => {
          toast.error(staleStateMessage(t, error, timezone) ?? getPunchErrorMessage(error, t('clock.toast.punchFailed')))
        },
      },
    )
  }

  const handleManagerPunch = (type: AttendanceEventType) => {
    if (selection.unavailable || !selection.selectedEmployeeId) return

    if (selection.isSelfSelected) {
      handleSelfPunch(type)
      return
    }

    punchEmployeeMutation.mutate(
      { employeeId: selection.selectedEmployeeId, type },
      {
        onSuccess: (response) => confirmPunch(response, selection.selectedEmployeeName),
        onError: (error) => {
          toast.error(staleStateMessage(t, error, timezone) ?? getPunchErrorMessage(error, t('clock.toast.punchEmployeeFailed')))
        },
      },
    )
  }

  return {
    handleSelfPunch,
    handleManagerPunch,
    isSelfPunchPending: punchClockMutation.isPending,
    isManagerPunchPending: selection.isSelfSelected
      ? punchClockMutation.isPending
      : punchEmployeeMutation.isPending,
  }
}

type ClockPunchHandlers = ReturnType<typeof useClockPunchHandlers>

type ManagerPunchControlsProps = {
  t: TFunction<'hr'>
  selection: EmployeeSelection
  punch: ClockPunchHandlers
}

function ManagerPunchControls({ t, selection, punch }: ManagerPunchControlsProps) {
  const access = useAccess()
  // Reading the team's attendance does not include punching; one's own clock has its own right.
  const canPunch = can(access, 'hr.attendance.punch') || (selection.isSelfSelected && can(access, 'hr.self.clock.punch'))
  return (
    <div className='flex flex-wrap items-end gap-3 max-sm:flex-col max-sm:items-stretch max-lg:w-full max-lg:[&_button]:min-h-11 pointer-coarse:[&_button]:min-h-11' data-testid='hr-clock-manager-actions'>
      <ClockEmployeeSelect
        employees={selection.employeeOptions}
        value={selection.selectedEmployeeId}
        disabled={selection.isEmployeesLoading}
        onChange={selection.setSelectedEmployeeId}
      />
      {canPunch ? (
        <AttendancePunchBar
          state={selection.state ?? 'CLOCKED_OUT'}
          statusLabel={selection.state ? undefined : t('clock.unavailable')}
          clockInBlockedByLeave={selection.response?.leaveBlocksClockIn === true}
          clockInBlockedReason={selection.isSelectedInactive ? t('punchBar.clockInInactive') : undefined}
          disabled={selection.unavailable}
          pending={punch.isManagerPunchPending}
          onPunch={punch.handleManagerPunch}
        />
      ) : null}
    </div>
  )
}

type ClockHeaderActionsProps = {
  t: TFunction<'hr'>
  view: ClockView
  canManageAttendance: boolean
  ownClock: HrClockResponse | undefined
  selection: EmployeeSelection
  punch: ClockPunchHandlers
}

function ClockHeaderActions({ t, view, canManageAttendance, ownClock, selection, punch }: ClockHeaderActionsProps) {
  if (view === 'missing') return null
  if (canManageAttendance) return <ManagerPunchControls t={t} selection={selection} punch={punch} />

  return ownClock ? <OwnPunchControls t={t} ownClock={ownClock} punch={punch} /> : null
}

/** Own punch bar; without the punch right (e.g. ACCOUNTING) the status shows and the buttons say why they are off. */
function OwnPunchControls({ t, ownClock, punch }: { t: TFunction<'hr'>; ownClock: HrClockResponse; punch: ClockPunchHandlers }) {
  const canPunch = can(useAccess(), 'hr.self.clock.punch')
  return (
    <div className='max-lg:w-full max-lg:[&_button]:min-h-11 pointer-coarse:[&_button]:min-h-11'>
      <AttendancePunchBar
        state={ownClock.state}
        disabled={!canPunch}
        clockInBlockedByLeave={ownClock.leaveBlocksClockIn === true}
        clockInBlockedReason={canPunch ? undefined : t('punchBar.noPunchPermission')}
        pending={punch.isSelfPunchPending}
        onPunch={punch.handleSelfPunch}
      />
    </div>
  )
}

function TodayTimelineSection({ events, changes, summary, timezone, t }: { events: readonly AttendanceEvent[]; changes?: readonly AttendanceEvent[]; summary: HrClockResponse['summary'] | undefined; timezone: string; t: TFunction<'hr'> }) {
  const today = getTenantLocalToday(events, timezone)
  const hints = useAttendanceHints({ from: today, to: today, own: true }, { running: Boolean(summary?.runningSince) })
  return (
    <>
      <section className='space-y-3 rounded-lg border bg-card p-4' aria-labelledby='today-timeline-heading'>
        <div>
          <h2 id='today-timeline-heading' className='text-lg font-semibold'>{t('clock.todayTimeline')}</h2>
          <p className='text-sm text-muted-foreground'>{t('clock.todayTimelineHint')}</p>
        </div>
        <AttendanceDaySummary summary={summary} timezone={timezone} t={t} configuredBreakHint={configuredBreakHint(hints, today)} />
        <DayHints data={hints.data} error={hints.error} />
        <TodayTimeline events={events} timezone={timezone} t={t} />
      </section>
      <OwnAttendanceChanges changes={changes} todayEvents={events} timezone={timezone} />
    </>
  )
}

/** The non-manager view: today's timeline and the own past days (AUT-3021). */
function OwnAttendance(props: { events: readonly AttendanceEvent[]; changes?: readonly AttendanceEvent[]; summary: HrClockResponse['summary'] | undefined; timezone: string; t: TFunction<'hr'> }) {
  return (
    <>
      <TodayTimelineSection {...props} />
      <MyAttendanceRequests timezone={props.timezone} />
      <MyAttendanceSection today={getTenantLocalToday(props.events, props.timezone)} timezone={props.timezone} />
    </>
  )
}

type ClockPageContentProps = {
  t: TFunction<'hr'>
  hasOwnClock: boolean
  todayEvents: readonly AttendanceEvent[]
  todaySummary: HrClockResponse['summary'] | undefined
  ownChanges?: readonly AttendanceEvent[]
  timezone: string
  isManager: boolean
  managerEmployeeId: string
  inactiveIds: ReadonlySet<string>
  selectionBlock: SelectionBlock
  employeesError: unknown
  employeeNames: ReadonlyMap<string, string>
  onSelectEmployee: (employeeId: string) => void
}

function SelectionBlockNotice({ t, block, error }: { t: TFunction<'hr'>; block: NonNullable<SelectionBlock>; error: unknown }) {
  if (block === 'loading') return <ClockPageSkeleton />
  if (block === 'error') {
    return (
      <Alert variant='destructive'>
        <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
        <AlertDescription>{getErrorMessage(error, t('clock.toast.loadTimeClockFailed'))}</AlertDescription>
      </Alert>
    )
  }

  return (
    <Alert data-testid='clock-employee-not-found'>
      <AlertTitle>{t('clock.employeeNotFound.title')}</AlertTitle>
    </Alert>
  )
}

function ClockPageContent({
  t,
  hasOwnClock,
  todayEvents,
  todaySummary,
  ownChanges,
  timezone,
  isManager,
  managerEmployeeId,
  inactiveIds,
  selectionBlock,
  employeesError,
  employeeNames,
  onSelectEmployee,
}: ClockPageContentProps) {
  const dayNotice = selectionBlock ? <SelectionBlockNotice t={t} block={selectionBlock} error={employeesError} /> : null

  return (
    <>
      {hasOwnClock && !isManager ? <OwnAttendance events={todayEvents} changes={ownChanges} summary={todaySummary} timezone={timezone} t={t} /> : null}

      {isManager ? (
        <ManagerAttendanceView
          t={t}
          dayNotice={dayNotice}
          inactiveIds={inactiveIds}
          selectedEmployeeId={managerEmployeeId}
          today={getTenantLocalToday(todayEvents, timezone)}
          timezone={timezone}
          employeeNames={employeeNames}
          onSelectEmployee={onSelectEmployee}
        />
      ) : null}
    </>
  )
}

type ClockPageBodyProps = ClockPageContentProps & {
  view: ClockView
  loadError: unknown
}

function ClockPageBody({ view, loadError, ...content }: ClockPageBodyProps) {
  const { t } = content
  if (view === 'missing') return <MissingEmployeeState t={t} />
  if (view === 'loading') return <ClockPageSkeleton />
  if (view === 'error') {
    return (
      <Alert variant='destructive'>
        <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
        <AlertDescription>
          {getErrorMessage(loadError, t('clock.toast.loadTimeClockFailed'))}
        </AlertDescription>
      </Alert>
    )
  }

  return <ClockPageContent {...content} />
}

export default function HrClockPage() {
  const access = useAccess()
  return isAttendanceReportOnly(access) ? <ReportReaderClockPage ownClock={<TimeClockPage />} /> : <TimeClockPage />
}

function TimeClockPage() {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const own = useOwnClock(t)
  const selection = useEmployeeSelection(own.me, own.clockQuery, own.hasNoOwnEmployee)
  const punch = useClockPunchHandlers(t, selection)
  const employeeNames = useMemo(
    () => new Map(selection.employeeOptions.map((employee) => [employee.id, employee.name])),
    [selection.employeeOptions],
  )

  return (
    <div className='space-y-6'>
      <div className='flex items-center justify-between gap-4 max-lg:flex-col max-lg:items-stretch' data-testid='hr-clock-header'>
        <div>
          <h2 className='text-2xl font-semibold tracking-tight'>{t('clock.pageTitle')}</h2>
        </div>
        <ClockHeaderActions
          t={t}
          view={own.view}
          canManageAttendance={own.canManageAttendance}
          ownClock={own.clockQuery.data}
          selection={selection}
          punch={punch}
        />
      </div>

      <ClockPageBody
        t={t}
        view={own.view}
        loadError={own.loadError}
        hasOwnClock={own.hasOwnClock}
        todayEvents={own.todayEvents}
        todaySummary={own.todaySummary}
        ownChanges={own.ownChanges}
        timezone={resolveClockTimezone(selection.response, own.me)}
        isManager={own.canManageAttendance}
        managerEmployeeId={own.canManageAttendance ? selection.selectedEmployeeId : ''}
        inactiveIds={selection.inactiveIds}
        selectionBlock={own.canManageAttendance ? selection.selectionBlock : null}
        employeesError={selection.employeesError}
        employeeNames={employeeNames}
        onSelectEmployee={selection.setSelectedEmployeeId}
      />
    </div>
  )
}
