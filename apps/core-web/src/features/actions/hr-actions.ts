import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, ChevronLeft, ChevronRight, UserPlus } from 'lucide-react'
import { toast } from 'sonner'

import type { Access } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { canBookLeave, canCreateEmployee, canUpdateEmployee, canManageHr, canViewTeamLeave } from './action-role-predicates'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS, toDataTableContextActions, type EntityActionDefinition } from './entity-action'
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
}

export type HrLeaveCancelRecord = {
  id: string
  canCancel: boolean
  /** BOOKED leave only (the backend rejects updates of cancelled leave). */
  canEdit: boolean
}

type CancelableLeaveBooking = {
  id: string
  status: string
  employeeId: string
  startOn: string
}

function canCancelLeaveBooking(
  booking: CancelableLeaveBooking,
  isManager: boolean,
  employeeId: string | undefined,
  today: string,
): boolean {
  return booking.status === 'BOOKED' && (
    isManager || (booking.employeeId === employeeId && booking.startOn >= today)
  )
}

function withSelectedBooking(
  bookings: readonly CancelableLeaveBooking[],
  selected: CancelableLeaveBooking | null,
): readonly CancelableLeaveBooking[] {
  return selected && !bookings.some((booking) => booking.id === selected.id) ? [...bookings, selected] : bookings
}

export type HrLeaveCancelContext = {
  onCancel: (bookingId: string) => void | Promise<void>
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

  return { book, previousMonth, nextMonth, currentMonth, previousYear, nextYear }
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
    confirm: {
      title: t('leave.cancelConfirmTitle'),
      description: t('leave.cancelConfirmDescription'),
      confirmLabel: t('leave.cancel'),
    },
    isAllowed: canBookLeave,
    isEnabled: (record) => record.canCancel,
    run: (record, { onCancel }) => onCancel(record.id),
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
  cancelLeave: (bookingId: string, options: { onSuccess: () => void; onError: (error: unknown) => void }) => void
  onCancelled: () => void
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
  const onCancel = useCallback((bookingId: string) => {
    cancelLeave(bookingId, {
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
  const cancelRecords = useMemo(
    () => (isMissingEmployee ? [] : withSelectedBooking(bookings, selectedBooking)).map((booking) => ({
      id: booking.id,
      canCancel: canCancelLeaveBooking(booking, isManager, employeeId, today),
      canEdit: booking.status === 'BOOKED' && booking.id === selectedId,
    })),
    [bookings, employeeId, isManager, isMissingEmployee, selectedBooking, selectedId, today],
  )
  usePublishMountedRecordActions('hr_leave', cancelRecords, cancelDefinitions, cancelContext, access, t('leave.bookingSheet.viewTitle'))
  const leaveCancelActions = useCallback((row: { id: string }) => {
    const record = cancelRecords.find((candidate) => candidate.id === row.id) ?? { id: row.id, canCancel: false, canEdit: false }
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
    }),
    [goToCurrentMonth, navigate, onNextMonth, onNextYear, onPreviousMonth, onPreviousYear, openCreateSheet],
  )
  const dispatchLeaveAction = useCallback(
    (actionId: string) => {
      if (isMissingEmployee) return true
      if (actionId === ENTITY_ACTION_IDS.hrLeaveBook) {
        openCreateSheet()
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
    [editMonthParams, isMissingEmployee, openCreateSheet, shiftYearBy, showsTeamLeave],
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
