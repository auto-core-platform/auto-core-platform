import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useEmployees } from '@/api/employees'
import {
  useCancelLeave,
  useHrMe,
  useMyLeave,
  useTeamLeave,
} from '@/api/hr'
import { useMonthHolidays } from '@/components/hr/useMonthHolidays'
import { LeaveLoadState } from '@/components/hr/LeaveLoadState'
import { LeaveBookingSheet, type LeaveEmployee } from '@/components/hr/LeaveBookingSheet'
import { LeaveReminderAlert } from '@/components/hr/LeaveReminderAlert'
import { LeaveYearEndDialog } from '@/components/hr/LeaveYearEndDialog'
import { LeavePendingSection } from '@/components/hr/LeavePendingRequests'
import { TeamLeaveMonthGrid } from '@/components/hr/TeamLeaveMonthGrid'
import { DataTable } from '@/components/data-table/DataTable'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { canManageHr, canReadEmployees, canViewTeamLeave } from '@/features/actions/action-role-predicates'
import { useHrLeaveRegistryActions } from '@/features/actions/hr-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { LeaveYearSwitcher } from './LeaveYearSwitcher'
import { useLeaveCreateSheet } from './useLeaveCreateSheet'
import { useLeaveMonth } from './leave-month-url-state'
import { useShowLeavePeriod } from './useShowLeavePeriod'
import { TeamLeaveMonthSwitcher } from './TeamLeaveMonthSwitcher'
import { RemainingLeaveBadge } from './RemainingLeaveBadge'
import { useLeaveBookingDetail } from './useLeaveBookingDetail'
import { ownAverageWorkday, toLeaveEmployees } from './leave-employees'
import { useLeaveTableColumns } from './useLeaveTableColumns'
import { useOwnLeaveRows } from './useOwnLeaveRows'

const DEFAULT_TIMEZONE = 'UTC'

function getTenantDate(timezone: string, date = new Date()): string {
  return formatLocalDateInZone(date, timezone)
}

function getTenantMonth(timezone: string): string {
  return getTenantDate(timezone).slice(0, 7)
}

function getMonthRange(month: string): { from: string; to: string } {
  const [yearText, monthText] = month.split('-')
  const lastDay = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

function MissingEmployeeState({ t }: { t: TFunction<'hr'> }) {
  const access = useAccess()
  return (
    <Alert>
      <AlertTitle>{t('leave.missingEmployee.title')}</AlertTitle>
      <AlertDescription className='flex flex-col items-start gap-2'>
        <span>{t('leave.missingEmployee.description')}</span>
        {canReadEmployees(access) ? (
          <Link className='font-medium underline underline-offset-4' to='/hr/employees'>
            {t('leave.missingEmployee.link')}
          </Link>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

export default function HrLeavePage() {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const hrMeQuery = useHrMe()
  const timezone = hrMeQuery.data?.timezone ?? DEFAULT_TIMEZONE
  const access = useAccess()
  const isManager = canManageHr(access)
  // A reader of team leave without the own-leave rights has no own section and no booking, but the calendar.
  const hasOwnLeave = can(access, 'hr.self.leave.read')
  const showsTeamLeave = canViewTeamLeave(access)
  const tenantToday = getTenantDate(timezone)
  const { month, shiftMonthBy, goToCurrentMonth, goToMonth, editMonthParams } = useLeaveMonth(getTenantMonth(timezone))
  const { focus: calendarFocus, showPeriod } = useShowLeavePeriod(goToMonth)
  const [leaveYear, setLeaveYear] = useState<number | null>(null)

  const isMissingEmployee = hasOwnLeave && !isManager && getErrorStatus(hrMeQuery.error) === 403

  useEffect(() => {
    if (!hrMeQuery.error || getErrorStatus(hrMeQuery.error) === 403) return
    toast.error(getErrorMessage(hrMeQuery.error, t('leave.toast.loadProfileFailed')))
  }, [hrMeQuery.error])

  const year = leaveYear ?? Number(tenantToday.slice(0, 4))
  const monthRange = getMonthRange(month)
  const myLeaveQuery = useMyLeave(year)
  const teamLeaveQuery = useTeamLeave(monthRange.from, monthRange.to)
  const holidays = useMonthHolidays(monthRange)
  const employeesQuery = useEmployees({ includeInactive: false, ownSites: true, limit: 100, fetchAll: true, enabled: canReadEmployees(access) })
  const cancelLeave = useCancelLeave()
  const { columnFilters, setColumnFilters, sorting, setSorting, pagination, setPagination } = useDataTableQuery({
    defaultPageSize: 10,
  })

  // Own days come from /hr/me (readable by everyone with an employee record), the others from the employee list.
  const meAverageWorkdayMinutes = ownAverageWorkday(hrMeQuery.data)
  const leaveEmployees: LeaveEmployee[] = useMemo(
    () => toLeaveEmployees(employeesQuery.data?.data ?? [], hrMeQuery.data),
    [employeesQuery.data?.data, hrMeQuery.data],
  )
  const { open: sheetOpen, setOpen: setSheetOpen, close: closeSheet, selection, begin: beginCreate, selectedEmployee } = useLeaveCreateSheet(
    hrMeQuery.data,
    leaveEmployees,
  )
  const { selectedBooking, openBookingDetail } = useLeaveBookingDetail(setSheetOpen)
  const { pagedBookings, pageCount } = useOwnLeaveRows(myLeaveQuery.data?.bookings, columnFilters, sorting, pagination)

  const openCreateSheet = useCallback((employeeId?: string, startOn?: string, endOn?: string) => {
    openBookingDetail(null)
    beginCreate(employeeId, startOn, endOn)
  }, [beginCreate, openBookingDetail])
  const handleBookLeave = useCallback(() => openCreateSheet(), [openCreateSheet])
  const [yearEndOpen, setYearEndOpen] = useState(false)
  const openYearEnd = useCallback(() => setYearEndOpen(true), [])
  const shiftYearBy = useCallback((offset: number) => {
    setLeaveYear((current) => (current ?? year) + offset)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }, [setPagination, year])
  const { leaveActions, leaveRunContext, leaveCancelActions, sheetCancel } = useHrLeaveRegistryActions({
    t,
    isMissingEmployee,
    showsTeamLeave,
    openCreateSheet: handleBookLeave,
    openYearEnd,
    shiftMonthBy,
    goToCurrentMonth,
    editMonthParams,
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

  const tableColumns = useLeaveTableColumns(t, leaveCancelActions, meAverageWorkdayMinutes)

  if (isMissingEmployee) {
    return (
      <div className='space-y-6'>
        <div>
          <h2 className='text-2xl font-semibold tracking-tight'>{t('leave.pageTitle')}</h2>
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
        </div>
        <div className='flex items-center gap-3 max-sm:flex-wrap max-sm:[&_button]:min-h-11'>
          {hasOwnLeave ? <RemainingLeaveBadge year={year} hrMe={hrMeQuery} myLeave={myLeaveQuery} averageWorkdayMinutes={meAverageWorkdayMinutes} /> : null}
          <RegistryActionButton
            action={leaveActions.yearEnd}
            record={{}}
            runContext={leaveRunContext}
            access={access}
            showIcon={false}
          />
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

      <LeaveReminderAlert leave={myLeaveQuery.data} />

      <LeavePendingSection employees={leaveEmployees} timezone={timezone} employeesLoading={employeesQuery.isLoading} onShowPeriod={showPeriod} />

      {hasOwnLeave ? (
        <section className='space-y-4' aria-labelledby='my-leave-heading'>
          <div className='flex items-center justify-between max-sm:flex-wrap max-sm:gap-3'>
            <div>
              <h3 id='my-leave-heading' className='text-lg font-semibold'>{t('leave.myLeave', { year })}</h3>
            </div>
            <LeaveYearSwitcher
              year={year}
              previous={leaveActions.previousYear}
              next={leaveActions.nextYear}
              runContext={leaveRunContext}
              access={access}
            />
          </div>
          <LeaveLoadState area='own' queries={[myLeaveQuery]} ignoreForbidden>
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
                hasOwnActionsColumn: true,
              }}
            />
          </LeaveLoadState>
        </section>
      ) : null}

      {showsTeamLeave ? (
        <section className='space-y-4' aria-labelledby='team-leave-heading'>
          <div className='flex items-center justify-between max-sm:flex-wrap max-sm:gap-3'>
            <div className='max-sm:w-full'>
              <h3 id='team-leave-heading' className='text-lg font-semibold'>{t('leave.teamLeave')}</h3>
            </div>
            <TeamLeaveMonthSwitcher
              month={month}
              actions={leaveActions}
              runContext={leaveRunContext}
              access={access}
            />
          </div>
          <LeaveLoadState area='team' queries={[teamLeaveQuery, employeesQuery]} withLoader>
            <TeamLeaveMonthGrid
              month={month}
              employees={leaveEmployees}
              leaveRequests={teamLeaveQuery.data ?? []}
              canBook={isManager}
              holidays={holidays}
              today={tenantToday}
              focus={calendarFocus}
              onEmptyCellClick={(employeeId, date) => openCreateSheet(employeeId, date, date)}
              onBookedCellClick={openBookingDetail}
            />
          </LeaveLoadState>
        </section>
      ) : null}

      <LeaveYearEndDialog open={yearEndOpen} onClose={() => setYearEndOpen(false)} />

      {selectedEmployee ? (
        <LeaveBookingSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          employee={selectedEmployee}
          employees={leaveEmployees}
          timezone={timezone}
          initialEmployeeId={selection.employeeId}
          initialStartOn={selection.startOn}
          initialEndOn={selection.endOn}
          booking={selectedBooking}
          cancel={sheetCancel}
          onShowMonth={goToMonth}
          requiresApproval={myLeaveQuery.data?.requiresApproval}
        />
      ) : null}
    </div>
  )
}
