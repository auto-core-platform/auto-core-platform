import { useCallback, useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, ChevronLeft, ChevronRight, UserPlus } from 'lucide-react'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canBookLeave, canManageHr, canViewTeamLeave } from './action-role-predicates'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { useActionParamDispatch } from './use-action-dialog-param'

export type HrPageActionContext = RecordActionNavigation & {
  onOpenCreate?: () => void
  onPreviousMonth?: () => void
  onNextMonth?: () => void
}

export type HrLeaveCancelRecord = {
  id: string
  canCancel: boolean
}

export type HrLeaveCancelContext = {
  onCancel: (bookingId: string) => void | Promise<void>
}

export function createHrEmployeeActions(t: TFunction<'hr'>) {
  const create: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrEmployeeCreate,
    kind: 'dialog',
    label: t('employees.createButton'),
    icon: UserPlus,
    isAllowedForRole: canManageHr,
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

export function createHrLeavePageActions(t: TFunction<'hr'>) {
  const book: EntityActionDefinition<object, HrPageActionContext> = {
    id: ENTITY_ACTION_IDS.hrLeaveBook,
    kind: 'dialog',
    label: t('leave.bookLeave'),
    icon: CalendarPlus,
    isAllowedForRole: canBookLeave,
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
    label: t('leave.previous'),
    icon: ChevronLeft,
    isAllowedForRole: canViewTeamLeave,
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
    label: t('leave.next'),
    icon: ChevronRight,
    isAllowedForRole: canViewTeamLeave,
    isEnabled: () => true,
    run: (_record, context) => {
      if (context.onNextMonth) {
        context.onNextMonth()
        return
      }
      openRecordActionDialog(APP_ROUTE_PATHS.hrLeave, ENTITY_ACTION_IDS.hrLeaveNextMonth, context)
    },
  }

  return { book, previousMonth, nextMonth }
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
    isAllowedForRole: canBookLeave,
    isEnabled: (record) => record.canCancel,
    run: (record, { onCancel }) => onCancel(record.id),
  }
}

export function useHrLeaveRegistryActions({
  t,
  isMissingEmployee,
  showsTeamLeave,
  openCreateSheet,
  shiftMonthBy,
}: {
  t: TFunction<'hr'>
  isMissingEmployee: boolean
  showsTeamLeave: boolean
  openCreateSheet: () => void
  shiftMonthBy: (offset: number) => void
}) {
  const navigate = useNavigate()
  const leaveActions = useMemo(() => createHrLeavePageActions(t), [t])
  const onPreviousMonth = useCallback(() => shiftMonthBy(-1), [shiftMonthBy])
  const onNextMonth = useCallback(() => shiftMonthBy(1), [shiftMonthBy])
  const leaveRunContext = useMemo<HrPageActionContext>(
    () => ({
      navigate,
      onOpenCreate: openCreateSheet,
      onPreviousMonth,
      onNextMonth,
    }),
    [navigate, onNextMonth, onPreviousMonth, openCreateSheet],
  )
  const dispatchLeaveAction = useCallback(
    (actionId: string) => {
      if (isMissingEmployee) return true
      if (actionId === ENTITY_ACTION_IDS.hrLeaveBook) {
        openCreateSheet()
        return true
      }
      if (actionId === ENTITY_ACTION_IDS.hrLeavePreviousMonth && showsTeamLeave) {
        onPreviousMonth()
        return true
      }
      if (actionId === ENTITY_ACTION_IDS.hrLeaveNextMonth && showsTeamLeave) {
        onNextMonth()
        return true
      }
      return false
    },
    [isMissingEmployee, onNextMonth, onPreviousMonth, openCreateSheet, showsTeamLeave],
  )
  useActionParamDispatch(dispatchLeaveAction)

  return { leaveActions, leaveRunContext }
}
