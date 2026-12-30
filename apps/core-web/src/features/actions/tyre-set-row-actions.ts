import type { TFunction } from 'i18next'
import { ArrowLeftRight, Download, FileText, LogIn, LogOut, MoveRight, Pencil, PhoneCall, Plus, Printer, Receipt, Ruler, Trash2 } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'

import type { TyreSet } from '@/api/tyre-storage'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import {
  canBillTyreStorageFee,
  canCreateSalesOrder,
  canCreateTyreSet,
  canPrintTyreSetTag,
  canRecordTyreMeasurement,
  canWriteTyreSet,
  canCheckInTyreSet,
  canCheckOutTyreSet,
  canDisposeTyreSet,
  canReadTyreSetsByCustomer,
  canMoveTyreSet,
} from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'
import { can, type Access } from '@/access/access'
import { tyreQuoteHref } from '@/features/tyre-storage/tyre-quote-link'
import { tyreSetFindings } from '@/features/tyre-storage/tyre-outbound-warning'

export type TyreSetRowActionContext = {
  navigate: NavigateFunction
  currentSearch?: string
}

export function createTyreSetTyreMeasurementAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<TyreSet, TyreSetRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetRecordTyreMeasurement,
    kind: 'navigate',
    label: t('tyreReport.record'),
    icon: Ruler,
    isAllowed: canRecordTyreMeasurement,
    isEnabled: (record) => Boolean(record.vehicleId),
    run: (record, { navigate, currentSearch }) => {
      const search = new URLSearchParams(currentSearch)
      search.set('action', 'recordTyreMeasurement')
      navigate(`${APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', record.id)}?${search}`)
    },
  }
}

export type TyreSetCustomerInformedContext = { markInformed: (tyreSet: TyreSet) => void }

/** AUT-4196: offered while the set has a tread or age finding. */
export function createTyreSetCustomerInformedAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreSet, TyreSetCustomerInformedContext> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetCustomerInformed,
    kind: 'run',
    label: t('tyreStorage.replacement.markInformed'),
    icon: PhoneCall,
    isAllowed: canWriteTyreSet,
    isEnabled: needsReplacement,
    run: (record, context) => {
      context.markInformed(record)
    },
  }
}

function needsReplacement(tyreSet: TyreSet): boolean {
  return tyreSet.status !== 'DISPOSED' && tyreSetFindings(tyreSet) !== null
}

/** AUT-4196: the quote for new tyres, prefilled with the set's customer, season and size. */
export function createTyreSetNewQuoteAction(t: TFunction<'inventory'>) {
  return {
    id: ENTITY_ACTION_IDS.tyreSetNewTyreQuote,
    kind: 'navigate',
    label: t('tyreStorage.replacement.quote'),
    icon: FileText,
    isAllowed: canCreateSalesOrder,
    isEnabled: (record) => Boolean(record.customerId) && needsReplacement(record),
    href: tyreQuoteHref,
    run: (record, { navigate }) => {
      navigate(tyreQuoteHref(record))
    },
  } satisfies EntityActionDefinition<TyreSet, { navigate: NavigateFunction }>
}

export type TyreSetDetailActionContext = TyreSetCustomerInformedContext & {
  navigate: NavigateFunction
  openEdit: () => void
  printTag: () => void
  openAction: (action: 'check-in' | 'check-out' | 'move' | 'dispose') => void
}

export type TyreSetDetailActionDefinition = EntityActionDefinition<
  TyreSet,
  TyreSetDetailActionContext
>

export function createTyreSetDetailActions(
  t: TFunction<'inventory'>,
): TyreSetDetailActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.tyreSetEdit,
      kind: 'dialog',
      label: t('actions.edit'),
      icon: Pencil,
      isAllowed: canWriteTyreSet,
      isEnabled: () => true,
      run: (_record, context) => {
        context.openEdit()
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetPrintTag,
      kind: 'run',
      label: t('actions.printTag'),
      icon: Printer,
      isAllowed: canPrintTyreSetTag,
      isEnabled: () => true,
      run: (_record, context) => {
        context.printTag()
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetCheckIn,
      kind: 'dialog',
      label: t('actions.checkIn'),
      icon: LogIn,
      isAllowed: canCheckInTyreSet,
      isEnabled: (record) => record.status !== 'DISPOSED' && record.status !== 'IN_STORAGE',
      run: (_record, context) => {
        context.openAction('check-in')
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetCheckOut,
      kind: 'dialog',
      label: t('actions.checkOut'),
      icon: LogOut,
      isAllowed: canCheckOutTyreSet,
      isEnabled: (record) => record.status === 'IN_STORAGE',
      run: (_record, context) => {
        context.openAction('check-out')
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetMove,
      kind: 'dialog',
      label: t('actions.move'),
      icon: MoveRight,
      isAllowed: canMoveTyreSet,
      isEnabled: (record) => record.status === 'IN_STORAGE' && Boolean(record.locationId),
      run: (_record, context) => {
        context.openAction('move')
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetDispose,
      kind: 'dialog',
      label: t('actions.dispose'),
      icon: Trash2,
      isAllowed: canDisposeTyreSet,
      isEnabled: (record) => record.status === 'IN_STORAGE',
      run: (_record, context) => {
        context.openAction('dispose')
      },
    },
    createTyreSetCustomerInformedAction(t) as TyreSetDetailActionDefinition,
    createTyreSetNewQuoteAction(t) as TyreSetDetailActionDefinition,
  ]
}

export type TyreSetBillFeeContext = { billFee: (tyreSet: TyreSet) => void }

/** AUT-4159: offered for a stored set whose fee is open (the API says so only while a fee is configured). */
export function createTyreSetBillFeeAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreSet, TyreSetBillFeeContext> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetBillStorageFee,
    kind: 'dialog',
    label: t('tyreStorage.fee.bill'),
    icon: Receipt,
    isAllowed: canBillTyreStorageFee,
    isEnabled: (record) => record.status === 'IN_STORAGE' && record.storageFeeOpen === true,
    run: (record, context) => {
      context.billFee(record)
    },
  }
}

export type TyreStorageListActionContext = {
  exportDueCsv: () => void | Promise<void>
  openCreate: () => void
  setViewMode: (mode: 'all' | 'due') => void
}

export type TyreStorageListActionRecord = {
  dueCount: number
}

export function createTyreStorageListActions(
  t: TFunction<'inventory'>,
  dueCount = 0,
): EntityActionDefinition<TyreStorageListActionRecord, TyreStorageListActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.tyreSetExportDueCsv,
      kind: 'run',
      label: t('actions.exportDueCsv'),
      icon: Download,
      isAllowed: canReadTyreSetsByCustomer,
      isEnabled: () => true,
      run: (_record, context) => context.exportDueCsv(),
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetCreate,
      kind: 'dialog',
      label: t('actions.tyreSet'),
      icon: Plus,
      isAllowed: canCreateTyreSet,
      isEnabled: () => true,
      run: (_record, context) => {
        context.openCreate()
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetShowAll,
      kind: 'run',
      label: t('actions.allSets'),
      isAllowed: canReadTyreSetsByCustomer,
      isEnabled: () => true,
      run: (_record, context) => {
        context.setViewMode('all')
      },
    },
    {
      id: ENTITY_ACTION_IDS.tyreSetShowDue,
      kind: 'run',
      label: t('tyreStorage.list.dueCount', { count: dueCount }),
      isAllowed: canReadTyreSetsByCustomer,
      isEnabled: () => true,
      run: (_record, context) => {
        context.setViewMode('due')
      },
    },
  ]
}

export type TyreReminderActionRecord = { selectedCount: number; maxCount: number }

/** "Erinnerung senden" of the due view. It acts on the ticked sets, so it is not offered in Cmd+K. */
export function createTyreSendReminderAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreReminderActionRecord, { openReminder: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetSendReminder,
    kind: 'dialog',
    label: t('tyreStorage.list.due.reminder.send'),
    isAllowed: canWriteTyreSet,
    isEnabled: (record) => record.selectedCount > 0 && record.selectedCount <= record.maxCount,
    run: (_record, context) => {
      context.openReminder()
    },
  }
}

export type TyreSwapActionRecord = { orderId: string; hasStoredSet: boolean }
export type TyreSwapActionContext = {
  navigate: NavigateFunction
  /** The open order page opens its dialog; without it (palette) the action opens the order with `?action=<id>`. */
  page?: { openSwap?: () => void }
}

/** Handing out a set and storing the removed one is desk work: create and update. */
export function canSwapTyreSets(access: Access | null | undefined): boolean {
  return canCreateTyreSet(access) && can(access, 'tyre.set.update')
}

/** Räderwechsel on an open work order: hand out the stored set and store the removed one. */
export function createTyreSwapAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreSwapActionRecord, TyreSwapActionContext> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetSwap,
    kind: 'dialog',
    label: t('tyreStorage.swap.open'),
    icon: ArrowLeftRight,
    isAllowed: canSwapTyreSets,
    isEnabled: (record) => record.hasStoredSet,
    run: (record, context) => {
      if (context.page?.openSwap) context.page.openSwap()
      else context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), ENTITY_ACTION_IDS.tyreSetSwap))
    },
  }
}

export type TyreStoreActionRecord = { orderId: string; storable: boolean }
export type TyreStoreActionContext = {
  navigate: NavigateFunction
  /** The open order page opens its dialog; without it (palette) the action opens the order with `?action=<id>`. */
  page?: { openStore?: () => void }
}

/** "Räder einlagern" of an open work order: the first set of a vehicle has no other entry there (AUT-4183). */
export function createTyreStoreAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreStoreActionRecord, TyreStoreActionContext> {
  return {
    id: ENTITY_ACTION_IDS.tyreSetStoreForOrder,
    kind: 'dialog',
    label: t('tyreStorage.summary.storeWheels'),
    icon: Plus,
    isAllowed: canCreateTyreSet,
    isEnabled: (record) => record.storable,
    run: (record, context) => {
      if (context.page?.openStore) context.page.openStore()
      else context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), ENTITY_ACTION_IDS.tyreSetStoreForOrder))
    },
  }
}

export type TyreOutboundActionRecord = { orderId: string; bookable: boolean }
export type TyreOutboundActionContext = {
  navigate: NavigateFunction
  /** The open order page runs the handler; without it (palette) the action opens the order with `?action=<id>`. */
  page?: { run?: () => void }
}

function createTyreOutboundAction(
  id: typeof ENTITY_ACTION_IDS.tyreSetOutboundAssign | typeof ENTITY_ACTION_IDS.tyreSetOutboundRemove,
  label: string,
): EntityActionDefinition<TyreOutboundActionRecord, TyreOutboundActionContext> {
  return {
    id,
    kind: 'run',
    label,
    isAllowed: (access) => can(access, 'tyre.set.update'),
    isEnabled: (record) => record.bookable,
    run: (record, context) => {
      if (context.page?.run) context.page.run()
      else context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), id))
    },
  }
}

/** Choose the outgoing set of a booked order (AUT-2440); same gate as the check-out itself. */
export function createTyreOutboundAssignAction(label: string) {
  return createTyreOutboundAction(ENTITY_ACTION_IDS.tyreSetOutboundAssign, label)
}

/** Removes the outgoing set assignment of a booked order (AUT-2440). */
export function createTyreOutboundRemoveAction(label: string) {
  return createTyreOutboundAction(ENTITY_ACTION_IDS.tyreSetOutboundRemove, label)
}
