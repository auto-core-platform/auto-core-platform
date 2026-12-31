import { canSelfCancelLeaveType, deductsLeave, leaveTypeLabelKey, type LeaveTypeValue } from '@/components/hr/leave-type'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, Download, UserPlus } from 'lucide-react'
import { toast } from 'sonner'

import type { Access } from '@/access/access'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useEmployees } from '@/api/employees'
import { useHrMe } from '@/api/hr'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { canBookLeave, canCreateEmployee, canReadEmployees, canUpdateEmployee, canManageHr, canViewTeamLeave } from './action-role-predicates'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS, toDataTableContextActions, type EntityActionDefinition } from './entity-action'
import { toLeaveEmployees } from '@/pages/hr/leave-employees'
import { usePublishMountedRecordActions } from './use-current-record-actions'
import { useActionParamDispatch, type ActionParamEdit } from './use-action-dialog-param'

let hrLeavePageActionsHidden = false

/** The leave page hides book and month moves when the member has no employee record. */
export function setHrLeavePageActionsHidden(hidden: boolean): void {
  hrLeavePageActionsHidden = hidden
}

export function areHrLeavePageActionsHidden(): boolean {
  return hrLeavePageActionsHidden
}

export type HrPageActionContext = RecordActionNavigation & {
  onOpenCreate?: () => void
  onPreviousMonth?: () => void
  onNextMonth?: () => void
  onCurrentMonth?: () => void
  onPreviousYear?: () => void
  onNextYear?: () => void
  onOpenYearEnd?: () => void
}

/** What the cancel question names, so a right-click on a long list cannot hit the wrong booking. */
export type HrLeaveCancelSummary = {
  employeeName: string
  startOn: string
  endOn: string
  minutesCharged: number
  /** Unknown (0) keeps the charged minutes instead of days. */
  avgMinutesPerWorkday: number
  /** Absent for own vacation bookings; other types are not credited back. */
  leaveType?: LeaveTypeValue
}

export type HrLeaveCancelRecord = {
  id: string
  summary: HrLeaveCancelSummary
  canCancel: boolean
  /** BOOKED leave only (the backend rejects updates of cancelled leave). */
  canEdit: boolean
}

type CancelableLeaveBooking = {
  id: string
  status: string
  employeeId: string
  startOn: string
  endOn: string
  /** Null for a colleague's booking, which the viewer cannot cancel anyway. */
  minutesCharged: number | null
  leaveType?: LeaveTypeValue
  employee?: { name: string }
}

type LeaveCancelEmployee = { id: string; name: string; averageWorkdayMinutes?: number }

function toCancelSummary(
  booking: CancelableLeaveBooking,
  employees: readonly LeaveCancelEmployee[],
  fallbackName: string,
): HrLeaveCancelSummary {
  const owner = employees.find((employee) => employee.id === booking.employeeId)
  return {
    employeeName: booking.employee?.name ?? owner?.name ?? fallbackName,
    startOn: booking.startOn,
    endOn: booking.endOn,
    minutesCharged: booking.minutesCharged ?? 0,
    avgMinutesPerWorkday: owner?.averageWorkdayMinutes ?? 0,
    leaveType: booking.leaveType,
  }
}

const NO_CANCEL_SUMMARY: HrLeaveCancelSummary = {
  employeeName: '',
  startOn: '',
  endOn: '',
  minutesCharged: 0,
  avgMinutesPerWorkday: 0,
}

/** Names and workday lengths of the bookings' owners (the cancel question names them); same queries as the page. */
function useLeaveCancelEmployees(): LeaveCancelEmployee[] {
  const canList = canReadEmployees(useAccess())
  const listed = useEmployees({ includeInactive: false, ownSites: true, limit: 100, fetchAll: true, enabled: canList }).data?.data
  const me = useHrMe().data
  return useMemo(() => toLeaveEmployees(listed ?? [], me), [listed, me])
}

/** Dialog title: type-neutral for bookings that never reduced the balance. */
export function leaveCancelTitle(t: TFunction<'hr'>, summary: Pick<HrLeaveCancelSummary, 'leaveType'>): string {
  return t(summary.leaveType && !deductsLeave(summary.leaveType) ? 'leave.cancelConfirmTitleOther' : 'leave.cancelConfirmTitle')
}

/** The cancel question naming employee, period and days (registry dialog and mechanic dialog). */
export function leaveCancelDescription(t: TFunction<'hr'>, summary: HrLeaveCancelSummary): string {
  if (summary.leaveType && !deductsLeave(summary.leaveType)) {
    return t('leave.cancelConfirmDescriptionOther', {
      type: t(leaveTypeLabelKey(summary.leaveType)),
      employee: summary.employeeName,
      from: formatIsoDateOnly(summary.startOn),
      to: formatIsoDateOnly(summary.endOn),
    })
  }
  return t('leave.cancelConfirmDescription', {
    employee: summary.employeeName,
    from: formatIsoDateOnly(summary.startOn),
    to: formatIsoDateOnly(summary.endOn),
    days: cancelDaysText(t, summary),
  })
}

function cancelDaysText(t: TFunction<'hr'>, summary: HrLeaveCancelSummary): string {
  const days = approxLeaveDays(summary.minutesCharged, summary.avgMinutesPerWorkday)
  if (days === null) return t('leaveMinutes.min', { count: summary.minutesCharged })
  return t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
}

function canCancelLeaveBooking(
  booking: CancelableLeaveBooking,
  isManager: boolean,
  employeeId: string | undefined,
  today: string,
): boolean {
  return (booking.status === 'BOOKED' || booking.status === 'REQUESTED') && (
    isManager || (booking.employeeId === employeeId && booking.startOn >= today && canSelfCancelLeaveType(booking.leaveType))
  )
}

function withSelectedBooking(
  bookings: readonly CancelableLeaveBooking[],
  selected: CancelableLeaveBooking | null,
): readonly CancelableLeaveBooking[] {
  return selected && !bookings.some((booking) => booking.id === selected.id) ? [...bookings, selected] : bookings
}

export type HrLeaveCancelContext = {
  onCancel: (bookingId: string, reason?: string) => void | Promise<void>
  onEdit: (bookingId: string) => void
}

export function createHrEmployeeActions(t: TFunction<'hr'>) {
  const create: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrEmployeeCreate,
    kind: 'dialog',
    label: t('employees.createButton'),
    icon: UserPlus,
    isAllowed: canCreateEmployee,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onOpenCreate) {
        context.onOpenCreate()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrEmployees, ENTITY_ACTION_IDS.hrEmployeeCreate, context)
    },
  }

  return { create }
}

export type HrEmployeeDeactivateRecord = { id: string; isActive: boolean }
export type HrEmployeeDeactivateContext = { onDeactivate: (employeeId: string) => void }

/** Cmd+K and row menu: opens the same deactivate dialog, whose confirmation shows the Rückgängig toast. */
export function createHrEmployeeDeactivateAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrEmployeeDeactivateRecord, HrEmployeeDeactivateContext> {
  return {
    id: ENTITY_ACTION_IDS.hrEmployeeDeactivate,
    kind: 'run',
    label: t('employees.deactivate'),
    isAllowed: canUpdateEmployee,
    isEnabled: (record) => record.isActive,
    run: (record, { onDeactivate }) => onDeactivate(record.id),
  }
}

export type HrEmployeeLeaveRecord = { raiseDays: string | null; serviceDateDirty: boolean }
export type HrEmployeeLeaveContext = { onRaise: () => void; onSaveServiceDate: () => void }

const canEditLeaveBalance = (access: Access) => can(access, 'hr.leave_balance.update')

/** Leave controls of the employee detail: confirm the 25-year raise, save the service date (AUT-4241). */
export function createHrEmployeeLeaveActions(t: TFunction<'hr'>) {
  const raise: EntityActionDefinition<HrEmployeeLeaveRecord, HrEmployeeLeaveContext> = {
    id: ENTITY_ACTION_IDS.hrEmployeeRaiseLeave,
    kind: 'run',
    label: t('employees.detailSheet.raiseAllowance', { days: '' }),
    labelFor: (record) => t('employees.detailSheet.raiseAllowance', { days: record.raiseDays ?? '' }),
    isAllowed: canEditLeaveBalance,
    isEnabled: (record) => record.raiseDays !== null,
    run: (_record, { onRaise }) => onRaise(),
  }
  const saveServiceDate: EntityActionDefinition<HrEmployeeLeaveRecord, HrEmployeeLeaveContext> = {
    id: ENTITY_ACTION_IDS.hrEmployeeSaveServiceDate,
    kind: 'run',
    label: t('employees.detailSheet.serviceFromSave'),
    isAllowed: canEditLeaveBalance,
    isEnabled: (record) => record.serviceDateDirty,
    run: (_record, { onSaveServiceDate }) => onSaveServiceDate(),
  }
  return { raise, saveServiceDate }
}

export type HrMonthExportRecord = { hasRecords: boolean }

/** The two payroll CSVs of the month view; the page runs them, the palette opens the view with `?action=`. */
export function createHrMonthExportActions(t: TFunction<'hr'>) {
  const exportAction = (
    id: string,
    label: string,
    run: (context: { exportDays: () => void; exportTotals: () => void }) => void,
  ): EntityActionDefinition<HrMonthExportRecord, { exportDays: () => void; exportTotals: () => void }> => ({
    id,
    kind: 'run',
    label,
    icon: Download,
    isAllowed: (access) => can(access, 'hr.attendance.report.read'),
    isEnabled: (record) => record.hasRecords,
    whenUnavailable: 'disable',
    run: (_record, context) => run(context),
  })
  return {
    days: exportAction(ENTITY_ACTION_IDS.hrAttendanceExportMonthDays, t('clock.month.export'), (context) => context.exportDays()),
    totals: exportAction(ENTITY_ACTION_IDS.hrAttendanceExportMonthTotals, t('clock.month.exportTotals'), (context) => context.exportTotals()),
  }
}

export function createHrLeavePageActions(t: TFunction<'hr'>) {
  const book: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveBook,
    kind: 'dialog',
    label: t('leave.bookLeave'),
    icon: CalendarPlus,
    isAllowed: canBookLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onOpenCreate) {
        context.onOpenCreate()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveBook, context)
    },
  }

  const yearEnd: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveYearEnd,
    kind: 'dialog',
    label: t('leave.yearEnd.title'),
    icon: CalendarClock,
    isAllowed: canEditLeaveBalance,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onOpenYearEnd) {
        context.onOpenYearEnd()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveYearEnd, context)
    },
  }

  const previousMonth: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeavePreviousMonth,
    kind: 'run',
    label: t('leave.previousMonth'),
    icon: ChevronLeft,
    isAllowed: canViewTeamLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onPreviousMonth) {
        context.onPreviousMonth()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeavePreviousMonth, context)
    },
  }

  const nextMonth: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveNextMonth,
    kind: 'run',
    label: t('leave.nextMonth'),
    icon: ChevronRight,
    isAllowed: canViewTeamLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onNextMonth) {
        context.onNextMonth()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveNextMonth, context)
    },
  }

  const currentMonth: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveCurrentMonth,
    kind: 'run',
    label: t('leave.currentMonth'),
    isAllowed: canViewTeamLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onCurrentMonth) {
        context.onCurrentMonth()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveCurrentMonth, context)
    },
  }

  const previousYear: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeavePreviousYear,
    kind: 'run',
    label: t('leave.previousYear'),
    icon: ChevronLeft,
    isAllowed: canBookLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onPreviousYear) {
        context.onPreviousYear()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeavePreviousYear, context)
    },
  }

  const nextYear: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveNextYear,
    kind: 'run',
    label: t('leave.nextYear'),
    icon: ChevronRight,
    isAllowed: canBookLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onNextYear) {
        context.onNextYear()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveNextYear, context)
    },
  }

  return { book, yearEnd, previousMonth, nextMonth, currentMonth, previousYear, nextYear }
}

/** The registry cancel action with its record and context, for the booking detail sheet. */
export type HrLeaveSheetCancel = {
  action: EntityActionDefinition<HrLeaveCancelRecord, HrLeaveCancelContext>
  record: HrLeaveCancelRecord
  context: HrLeaveCancelContext
  /** The registry edit action of the same booking (rides along so the page passes one prop). */
  edit?: HrLeaveSheetEdit
}

/** The registry edit action with its record and context, for the booking detail sheet. */
export type HrLeaveSheetEdit = Omit<HrLeaveSheetCancel, 'edit'> & {
  editing: boolean
  onEditingChange: (editing: boolean) => void
}

export function createHrLeaveEditAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrLeaveCancelRecord, HrLeaveCancelContext> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveEdit,
    kind: 'run',
    label: t('leave.bookingSheet.edit'),
    isAllowed: canManageHr,
    isEnabled: (record) => record.canEdit,
    run: (record, { onEdit }) => onEdit(record.id),
  }
}

export function createHrLeaveCancelAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrLeaveCancelRecord, HrLeaveCancelContext> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveCancel,
    kind: 'run',
    label: t('leave.cancel'),
    destructive: true,
    confirm: ({ summary }) => ({
      title: leaveCancelTitle(t, summary),
      description: leaveCancelDescription(t, summary),
      confirmLabel: t('leave.cancel'),
      reason: { label: t('leave.cancelReasonLabel'), placeholder: t('leave.cancelReasonPlaceholder'), maxLength: 500 },
    }),
    isAllowed: canBookLeave,
    isEnabled: (record) => record.canCancel,
    run: (record, { onCancel }, input) => onCancel(record.id, input?.reason),
  }
}

type LeaveRegistryParams = {
  t: TFunction<'hr'>
  isMissingEmployee: boolean
  access: Access
  bookings: readonly CancelableLeaveBooking[]
  selectedBooking: CancelableLeaveBooking | null
  isManager: boolean
  employeeId: string | undefined
  today: string
  cancelLeave: (variables: { id: string; reason?: string }, options: { onSuccess: () => void; onError: (error: unknown) => void }) => void
  onCancelled: () => void
}

type LeaveCancelRecordsParams = Pick<
  LeaveRegistryParams,
  't' | 'isMissingEmployee' | 'bookings' | 'selectedBooking' | 'isManager' | 'employeeId' | 'today'
> & { selectedId: string | null }

function useLeaveCancelRecords({
  t,
  isMissingEmployee,
  bookings,
  selectedBooking,
  isManager,
  employeeId,
  today,
  selectedId,
}: LeaveCancelRecordsParams): HrLeaveCancelRecord[] {
  const employees = useLeaveCancelEmployees()
  return useMemo(
    () => (isMissingEmployee ? [] : withSelectedBooking(bookings, selectedBooking)).map((booking) => ({
      id: booking.id,
      summary: toCancelSummary(booking, employees, t('leave.bookingSheet.employeeFallback')),
      canCancel: canCancelLeaveBooking(booking, isManager, employeeId, today),
      canEdit: booking.status === 'BOOKED' && booking.id === selectedId,
    })),
    [bookings, employeeId, employees, isManager, isMissingEmployee, selectedBooking, selectedId, t, today],
  )
}

function useLeaveCancelActions({
  t,
  isMissingEmployee,
  access,
  bookings,
  selectedBooking,
  isManager,
  employeeId,
  today,
  cancelLeave,
  onCancelled,
}: LeaveRegistryParams) {
  const onCancel = useCallback((bookingId: string, reason?: string) => {
    cancelLeave({ id: bookingId, reason }, {
      onSuccess: onCancelled,
      onError: (error) => {
        toast.error(getErrorMessage(error, t('leave.toast.cancelFailed')))
      },
    })
  }, [cancelLeave, onCancelled, t])
  const cancelAction = useMemo(() => createHrLeaveCancelAction(t), [t])
  const [editingId, setEditingId] = useState<string | null>(null)
  const selectedId = selectedBooking?.id ?? null
  useEffect(() => {
    setEditingId(null)
  }, [selectedId])
  const onEdit = useCallback((bookingId: string) => setEditingId(bookingId), [])
  const editAction = useMemo(() => createHrLeaveEditAction(t), [t])
  const cancelDefinitions = useMemo(() => [editAction, cancelAction], [editAction, cancelAction])
  const cancelContext = useMemo(() => ({ onCancel, onEdit }), [onCancel, onEdit])
  const cancelRecords = useLeaveCancelRecords({ t, isMissingEmployee, bookings, selectedBooking, isManager, employeeId, today, selectedId })
  usePublishMountedRecordActions('hr_leave', cancelRecords, cancelDefinitions, cancelContext, access, t('leave.bookingSheet.viewTitle'))
  const leaveCancelActions = useCallback((row: { id: string }) => {
    const record = cancelRecords.find((candidate) => candidate.id === row.id) ?? { id: row.id, summary: NO_CANCEL_SUMMARY, canCancel: false, canEdit: false }
    return toDataTableContextActions([cancelAction], access, record, cancelContext).map((action) => ({
      id: action.id,
      label: action.label,
      destructive: action.destructive,
      onClick: () => action.onClick(record),
    }))
  }, [access, cancelAction, cancelContext, cancelRecords])

  const selectedRecord = selectedBooking ? cancelRecords.find((record) => record.id === selectedBooking.id) : undefined
  const base = selectedRecord && { action: cancelAction, record: selectedRecord, context: cancelContext }
  const sheetCancel: HrLeaveSheetCancel | undefined = base && {
    ...base,
    edit: {
      ...base,
      action: editAction,
      editing: editingId === selectedId,
      onEditingChange: (editing) => setEditingId(editing ? selectedId : null),
    },
  }

  return { leaveCancelActions, sheetCancel }
}

/** Months to move per leave action id (`null` = back to the current month) and years to move per id. */
const MONTH_ACTION_OFFSETS = new Map<string, number | null>([
  [ENTITY_ACTION_IDS.hrLeavePreviousMonth, -1],
  [ENTITY_ACTION_IDS.hrLeaveNextMonth, 1],
  [ENTITY_ACTION_IDS.hrLeaveCurrentMonth, null],
])
const YEAR_ACTION_OFFSETS = new Map<string, number>([
  [ENTITY_ACTION_IDS.hrLeavePreviousYear, -1],
  [ENTITY_ACTION_IDS.hrLeaveNextYear, 1],
])

export function useHrLeaveRegistryActions({
  t,
  isMissingEmployee,
  showsTeamLeave,
  openCreateSheet,
  openYearEnd,
  shiftMonthBy,
  goToCurrentMonth,
  editMonthParams,
  shiftYearBy,
  access,
  bookings,
  selectedBooking,
  isManager,
  employeeId,
  today,
  cancelLeave,
  onCancelled,
}: LeaveRegistryParams & {
  showsTeamLeave: boolean
  openCreateSheet: () => void
  openYearEnd?: () => void
  shiftMonthBy: (offset: number) => void
  goToCurrentMonth: () => void
  editMonthParams: (offset: number | null) => ActionParamEdit
  shiftYearBy: (offset: number) => void
}) {
  const navigate = useNavigate()
  const leaveActions = useMemo(() => createHrLeavePageActions(t), [t])
  const onPreviousMonth = useCallback(() => shiftMonthBy(-1), [shiftMonthBy])
  const onNextMonth = useCallback(() => shiftMonthBy(1), [shiftMonthBy])
  const onPreviousYear = useCallback(() => shiftYearBy(-1), [shiftYearBy])
  const onNextYear = useCallback(() => shiftYearBy(1), [shiftYearBy])
  const leaveRunContext = useMemo<HrPageActionContext>(
    () => ({
      navigate,
      onOpenCreate: openCreateSheet,
      onPreviousMonth,
      onNextMonth,
      onCurrentMonth: goToCurrentMonth,
      onPreviousYear,
      onNextYear,
      onOpenYearEnd: openYearEnd,
    }),
    [goToCurrentMonth, navigate, onNextMonth, onNextYear, onPreviousMonth, onPreviousYear, openCreateSheet, openYearEnd],
  )
  const dispatchLeaveAction = useCallback(
    (actionId: string) => {
      if (isMissingEmployee) return true
      if (actionId === ENTITY_ACTION_IDS.hrLeaveBook) {
        openCreateSheet()
        return true
      }
      if (actionId === ENTITY_ACTION_IDS.hrLeaveYearEnd) {
        openYearEnd?.()
        return true
      }
      const monthOffset = MONTH_ACTION_OFFSETS.get(actionId)
      if (monthOffset !== undefined) return showsTeamLeave && editMonthParams(monthOffset)
      const yearOffset = YEAR_ACTION_OFFSETS.get(actionId)
      if (yearOffset !== undefined) {
        shiftYearBy(yearOffset)
        return true
      }
      return false
    },
    [editMonthParams, isMissingEmployee, openCreateSheet, openYearEnd, shiftYearBy, showsTeamLeave],
  )
  useActionParamDispatch(dispatchLeaveAction)
  useEffect(() => {
    setHrLeavePageActionsHidden(isMissingEmployee)
    return () => setHrLeavePageActionsHidden(false)
  }, [isMissingEmployee])

  const { leaveCancelActions, sheetCancel } = useLeaveCancelActions({
    t,
    isMissingEmployee,
    access,
    bookings,
    selectedBooking,
    isManager,
    employeeId,
    today,
    cancelLeave,
    onCancelled,
  })

  return { leaveActions, leaveRunContext, leaveCancelActions, sheetCancel }
}
