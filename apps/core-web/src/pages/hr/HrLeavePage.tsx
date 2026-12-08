import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import type { Employee } from '@/api/employees'
import { useEmployees } from '@/api/employees'
import {
  type LeaveRequest,
  useCancelLeave,
  useEmployeeWorkSchedule,
  useHrMe,
  useMyLeave,
  useTeamLeave,
} from '@/api/hr'
import { LeaveBookingSheet } from '@/components/hr/LeaveBookingSheet'
import { TeamLeaveMonthGrid } from '@/components/hr/TeamLeaveMonthGrid'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { canManageHr, canViewTeamLeave } from '@/features/actions/action-role-predicates'
import { useHrLeaveRegistryActions } from '@/features/actions/hr-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { formatLocalDateInZone, formatMonthYear } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { LeaveYearSwitcher } from './LeaveYearSwitcher'
import { RemainingLeaveBadge } from './RemainingLeaveBadge'
import { useLeaveBookingDetail } from './useLeaveBookingDetail'
import { useOwnLeaveRows } from './useOwnLeaveRows'

type LeaveEmployee = Pick<Employee, 'id' | 'name' | 'role'>
type LeaveTableRow = LeaveRequest

const DEFAULT_TIMEZONE = 'UTC'

function getTenantDate(timezone: string, date = new Date()): string {
  return formatLocalDateInZone(date, timezone)
}

function getTenantMonth(timezone: string): string {
  return getTenantDate(timezone).slice(0, 7)
}

function shiftMonth(month: string, offset: number): string {
  const [yearText, monthText] = month.split('-')
  const shifted = new Date(Date.UTC(Number(yearText), Number(monthText) - 1 + offset, 1))
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`
}

function getMonthRange(month: string): { from: string; to: string } {
  const [yearText, monthText] = month.split('-')
  const lastDay = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

function formatMonthLabel(month: string): string {
  const [yearText, monthText] = month.split('-')
  return formatMonthYear(
    new Date(Date.UTC(Number(yearText), Number(monthText) - 1, 1)),
    DEFAULT_TIMEZONE,
  )
}

function MissingEmployeeState({ t }: { t: TFunction<'hr'> }) {
  return (
    <Alert>
      <AlertTitle>{t('leave.missingEmployee.title')}</AlertTitle>
      <AlertDescription className='flex flex-col items-start gap-2'>
        <span>{t('leave.missingEmployee.description')}</span>
        <Link className='font-medium underline underline-offset-4' to='/hr/employees'>
          {t('leave.missingEmployee.link')}
        </Link>
      </AlertDescription>
    </Alert>
  )
}

export default function HrLeavePage() {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const hrMeQuery = useHrMe()
  const meScheduleQuery = useEmployeeWorkSchedule(hrMeQuery.data?.employee.id ?? null)
  const timezone = hrMeQuery.data?.timezone ?? DEFAULT_TIMEZONE
  const access = useAccess()
  const isManager = canManageHr(access)
  const showsTeamLeave = canViewTeamLeave(access)
  const tenantToday = getTenantDate(timezone)
  const [month, setMonth] = useState(() => getTenantMonth(DEFAULT_TIMEZONE))
  const [leaveYear, setLeaveYear] = useState<number | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | undefined>()
  const [selectedStartOn, setSelectedStartOn] = useState<string | undefined>()
  const [selectedEndOn, setSelectedEndOn] = useState<string | undefined>()

  useEffect(() => {
    if (hrMeQuery.data?.timezone) setMonth(getTenantMonth(hrMeQuery.data.timezone))
  }, [hrMeQuery.data?.timezone])

  const isMissingEmployee = !isManager && getErrorStatus(hrMeQuery.error) === 403

  useEffect(() => {
    if (!hrMeQuery.error || getErrorStatus(hrMeQuery.error) === 403) return
    toast.error(getErrorMessage(hrMeQuery.error, t('leave.toast.loadProfileFailed')))
  }, [hrMeQuery.error])

  const year = leaveYear ?? Number(tenantToday.slice(0, 4))
  const monthRange = getMonthRange(month)
  const myLeaveQuery = useMyLeave(year)
  const teamLeaveQuery = useTeamLeave(monthRange.from, monthRange.to)
  const employeesQuery = useEmployees({ includeInactive: false, limit: 100 })
  const cancelLeave = useCancelLeave()
  const { selectedBooking, openBookingDetail } = useLeaveBookingDetail(setSheetOpen)
  const { columnFilters, setColumnFilters, sorting, setSorting, pagination, setPagination } = useDataTableQuery({
    defaultPageSize: 10,
  })

  const leaveEmployees: LeaveEmployee[] = useMemo(
    () => (employeesQuery.data?.data ?? []).map(({ id, name, role }) => ({ id, name, role })),
    [employeesQuery.data?.data],
  )
  const { pagedBookings, pageCount } = useOwnLeaveRows(myLeaveQuery.data?.bookings, columnFilters, sorting, pagination)

  const tableColumns = useMemo<ColumnDef<LeaveTableRow>[]>(
    () => [
      {
        accessorKey: 'startOn',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.dateRange')} />,
        cell: ({ row }) =>
          `${formatIsoDateOnly(row.original.startOn)} – ${formatIsoDateOnly(row.original.endOn)}`,
      },
      {
        accessorKey: 'minutesCharged',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.chargedMin')} />,
        cell: ({ row }) => row.original.minutesCharged,
      },
      {
        accessorKey: 'status',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.status')} />,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'note',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.note')} />,
        cell: ({ row }) => row.original.note || i18n.t('common:placeholders.missing'),
      },
    ],
    [t],
  )

  const selectedEmployee =
    leaveEmployees.find((employee) => employee.id === selectedEmployeeId) ??
    hrMeQuery.data?.employee ??
    leaveEmployees[0]
  const openCreateSheet = useCallback((employeeId?: string, startOn?: string, endOn?: string) => {
    openBookingDetail(null)
    setSelectedEmployeeId(
      employeeId ?? hrMeQuery.data?.employee.id ?? leaveEmployees[0]?.id,
    )
    setSelectedStartOn(startOn)
    setSelectedEndOn(endOn)
    setSheetOpen(true)
  }, [hrMeQuery.data?.employee.id, leaveEmployees, openBookingDetail])
  const handleBookLeave = useCallback(() => openCreateSheet(), [openCreateSheet])
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  const shiftMonthBy = useCallback((offset: number) => setMonth((current) => shiftMonth(current, offset)), [])
  const shiftYearBy = useCallback((offset: number) => {
    setLeaveYear((current) => (current ?? year) + offset)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }, [setPagination, year])
  const { leaveActions, leaveRunContext, leaveCancelActions, sheetCancel } = useHrLeaveRegistryActions({
    t,
    isMissingEmployee,
    showsTeamLeave,
    openCreateSheet: handleBookLeave,
    shiftMonthBy,
    shiftYearBy,
    access,
    bookings: pagedBookings,
    selectedBooking: sheetOpen ? selectedBooking : null,
    isManager,
    employeeId: hrMeQuery.data?.employee.id,
    today: tenantToday,
    cancelLeave: cancelLeave.mutate,
    onCancelled: closeSheet,
  })

  if (isMissingEmployee) {
    return (
      <div className='space-y-6'>
        <div>
          <h2 className='text-2xl font-semibold tracking-tight'>{t('leave.pageTitle')}</h2>
          <p className='text-muted-foreground'>{t('leave.pageDescription')}</p>
        </div>
        <MissingEmployeeState t={t} />
      </div>
    )
  }

  return (
    <div className='space-y-8'>
      <div className='flex items-center justify-between max-sm:flex-wrap max-sm:gap-3'>
        <div className='max-sm:w-full'>
          <h2 className='text-2xl font-semibold tracking-tight'>{t('leave.pageTitle')}</h2>
          <p className='text-muted-foreground'>{t('leave.pageDescription')}</p>
        </div>
        <div className='flex items-center gap-3 max-sm:flex-wrap max-sm:[&_button]:min-h-11'>
          <RemainingLeaveBadge year={year} hrMe={hrMeQuery} myLeave={myLeaveQuery} schedule={meScheduleQuery} />
          <RegistryActionButton
            action={leaveActions.book}
            record={{}}
            runContext={leaveRunContext}
            access={access}
            variant='default'
            showIcon={false}
          />
        </div>
      </div>

      <section className='space-y-4' aria-labelledby='my-leave-heading'>
        <div className='flex items-center justify-between max-sm:flex-wrap max-sm:gap-3'>
          <div>
            <h3 id='my-leave-heading' className='text-lg font-semibold'>{t('leave.myLeave', { year })}</h3>
            <p className='text-sm text-muted-foreground'>{t('leave.myLeaveHint')}</p>
          </div>
          <LeaveYearSwitcher
            year={year}
            previous={leaveActions.previousYear}
            next={leaveActions.nextYear}
            runContext={leaveRunContext}
            access={access}
          />
        </div>
        <DataTable
          columns={tableColumns}
          data={pagedBookings}
          pageCount={pageCount}
          isLoading={myLeaveQuery.isLoading}
          searchColumn='startOn'
          searchPlaceholder={t('leave.searchPlaceholder')}
          columnFilters={columnFilters}
          setColumnFilters={setColumnFilters}
          sorting={sorting}
          setSorting={setSorting}
          pagination={pagination}
          setPagination={setPagination}
          rowBehaviour={{
            onRowClick: openBookingDetail,
            getRowContextActions: leaveCancelActions,
          }}
        />
      </section>

      {showsTeamLeave ? (
        <section className='space-y-4' aria-labelledby='team-leave-heading'>
          <div className='flex items-center justify-between max-sm:flex-wrap max-sm:gap-3'>
            <div className='max-sm:w-full'>
              <h3 id='team-leave-heading' className='text-lg font-semibold'>{t('leave.teamLeave')}</h3>
              <p className='text-sm text-muted-foreground'>{t('leave.teamLeaveHint')}</p>
            </div>
            <div className='flex items-center gap-2 max-sm:[&_button]:min-h-11'>
              <RegistryActionButton
                action={leaveActions.previousMonth}
                record={{}}
                runContext={leaveRunContext}
                access={access}
                variant='outline'
                size='sm'
                showIcon={false}
              />
              <span className='min-w-36 text-center text-sm font-medium'>{formatMonthLabel(month)}</span>
              <RegistryActionButton
                action={leaveActions.nextMonth}
                record={{}}
                runContext={leaveRunContext}
                access={access}
                variant='outline'
                size='sm'
                showIcon={false}
              />
            </div>
          </div>
          <TeamLeaveMonthGrid
            month={month}
            employees={leaveEmployees}
            leaveRequests={teamLeaveQuery.data ?? []}
            canBook={isManager}
            onEmptyCellClick={(employeeId, date) => openCreateSheet(employeeId, date, date)}
            onBookedCellClick={openBookingDetail}
          />
        </section>
      ) : null}

      {selectedEmployee ? (
        <LeaveBookingSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          employee={selectedEmployee}
          employees={leaveEmployees}
          timezone={timezone}
          initialEmployeeId={selectedEmployeeId}
          initialStartOn={selectedStartOn}
          initialEndOn={selectedEndOn}
          booking={selectedBooking}
          cancel={sheetCancel}
        />
      ) : null}
    </div>
  )
}
