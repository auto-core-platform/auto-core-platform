import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { ArrowLeft, Ban, CalendarDays, Copy, FileText, PackageCheck, PenLine, Plus, Upload, UserMinus, UserPlus } from 'lucide-react'

import { can } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleOrderActionRecord = {
  id: string
  status: string
  hasVendor: boolean
  /** A deposit noted on the order is checked before the customer's part ends. */
  depositNote?: string | null
}

export type VehicleOrderActionContext = {
  navigate: NavigateFunction
  markOrdered: () => void | Promise<void>
  copy: () => void | Promise<void>
  cancel: (reason: string, depositChecked: boolean) => void | Promise<void>
}

const isOpen = (status: string) => status === 'DRAFT' || status === 'ORDERED' || status === 'VIN_ASSIGNED'

export function createVehicleOrderListActions(t: TFunction<'vehicleStock'>) {
  const create: EntityActionDefinition<object, { navigate: NavigateFunction }> = {
    id: ENTITY_ACTION_IDS.vehicleOrderCreate,
    kind: 'navigate',
    label: t('orders.create'),
    icon: Plus,
    isAllowed: (access) => can(access, 'vehicle_order.create'),
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleOrderNew)
    },
  }
  return { create }
}

export function createVehicleOrderActions(t: TFunction<'vehicleStock'>) {
  const back: EntityActionDefinition<VehicleOrderActionRecord, VehicleOrderActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleOrderBack,
    kind: 'navigate',
    label: t('orders.back'),
    icon: ArrowLeft,
    isAllowed: (access) => can(access, 'vehicle_order.read'),
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleOrders)
    },
  }

  const markOrdered: EntityActionDefinition<VehicleOrderActionRecord, VehicleOrderActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleOrderMarkOrdered,
    kind: 'run',
    label: t('orders.markOrdered'),
    icon: PackageCheck,
    isAllowed: (access) => can(access, 'vehicle_order.update'),
    isEnabled: (record) => record.status === 'DRAFT' && record.hasVendor,
    whenUnavailable: (record) => (record.status === 'DRAFT' ? 'disable' : 'hide'),
    run: (_record, { markOrdered: run }) => run(),
  }

  const copy: EntityActionDefinition<VehicleOrderActionRecord, VehicleOrderActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleOrderCopy,
    kind: 'run',
    label: t('orders.copy'),
    icon: Copy,
    isAllowed: (access) => can(access, 'vehicle_order.create'),
    isEnabled: (record) => Boolean(record.id),
    run: (_record, { copy: run }) => run(),
  }

  const cancel: EntityActionDefinition<VehicleOrderActionRecord, VehicleOrderActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleOrderCancel,
    kind: 'run',
    label: t('orders.cancel'),
    icon: Ban,
    destructive: true,
    confirm: (record) => ({
      title: t('orders.cancelDialog.title'),
      description: record.depositNote
        ? t('orders.cancelDialog.deposit', { note: record.depositNote })
        : t('orders.cancelDialog.description'),
      reason: { label: t('orders.cancelDialog.reason'), maxLength: 500, required: true },
      confirmLabel: t('orders.cancelDialog.submit'),
      cancelLabel: t('orders.keep'),
    }),
    isAllowed: (access) => can(access, 'vehicle_order.cancel'),
    isEnabled: (record) => isOpen(record.status),
    // Confirmed only if the dialog named a noted deposit; otherwise the server refuses a note added meanwhile.
    run: (record, { cancel: run }, input) => run(input?.reason ?? '', Boolean(record.depositNote)),
  }

  return { back, markOrdered, copy, cancel }
}

export function createVehicleOrderDateAction(t: TFunction<'vehicleStock'>) {
  const changeDate: EntityActionDefinition<{ status: string }, { open: () => void }> = {
    id: ENTITY_ACTION_IDS.vehicleOrderChangeDate,
    kind: 'run',
    label: t('orders.dates.change'),
    icon: CalendarDays,
    isAllowed: (access) => can(access, 'vehicle_order.update'),
    isEnabled: (record) => isOpen(record.status),
    run: (_record, { open }) => open(),
  }
  return changeDate
}

export type VehicleOrderCustomerRecord = {
  id: string
  status: string
  hasCustomer: boolean
  signature: string
}

export type VehicleOrderCustomerContext = {
  openCustomer: () => void
  openUpload: () => void
  openWithdraw: () => void
  reopen: (reason: string) => void | Promise<void>
}

/** AUT-4548: the customer part of an order: give it to a customer, sign, change and withdraw. */
export function createVehicleOrderCustomerActions(t: TFunction<'vehicleStock'>) {
  type Action = EntityActionDefinition<VehicleOrderCustomerRecord, VehicleOrderCustomerContext>
  const update: Action['isAllowed'] = (access) => can(access, 'vehicle_order.update')
  const signed = (record: VehicleOrderCustomerRecord) => record.signature === 'SIGNED'

  const assign: Action = {
    id: ENTITY_ACTION_IDS.vehicleOrderAssignCustomer,
    kind: 'dialog',
    label: t('orders.customer.assign'),
    icon: UserPlus,
    isAllowed: update,
    isEnabled: (record) => isOpen(record.status) && !record.hasCustomer,
    run: (_record, { openCustomer }) => openCustomer(),
  }

  const edit: Action = {
    id: ENTITY_ACTION_IDS.vehicleOrderEditCustomer,
    kind: 'dialog',
    label: t('orders.customer.edit'),
    icon: PenLine,
    isAllowed: update,
    // Also when signed: salesperson and deposit note are not part of the signature.
    isEnabled: (record) => isOpen(record.status) && record.hasCustomer,
    run: (_record, { openCustomer }) => openCustomer(),
  }

  const upload: Action = {
    id: ENTITY_ACTION_IDS.vehicleOrderUploadSigned,
    kind: 'dialog',
    label: t('orders.customer.upload'),
    icon: Upload,
    isAllowed: update,
    isEnabled: (record) => isOpen(record.status) && record.hasCustomer && !signed(record),
    run: (_record, { openUpload }) => openUpload(),
  }

  const reopen: Action = {
    id: ENTITY_ACTION_IDS.vehicleOrderReopen,
    kind: 'run',
    label: t('orders.customer.reopen'),
    icon: PenLine,
    confirm: {
      title: t('orders.customer.reopenDialog.title'),
      description: t('orders.customer.reopenDialog.description'),
      reason: { label: t('orders.customer.reason'), maxLength: 500, required: true },
      confirmLabel: t('orders.customer.reopen'),
      cancelLabel: t('orders.keep'),
    },
    isAllowed: update,
    isEnabled: (record) => isOpen(record.status) && signed(record),
    run: (_record, context, input) => context.reopen(input?.reason ?? ''),
  }

  const withdraw: Action = {
    id: ENTITY_ACTION_IDS.vehicleOrderWithdraw,
    kind: 'dialog',
    label: t('orders.customer.withdraw'),
    icon: UserMinus,
    isAllowed: update,
    isEnabled: (record) => isOpen(record.status) && record.hasCustomer,
    run: (_record, { openWithdraw }) => openWithdraw(),
  }

  return { assign, edit, upload, reopen, withdraw }
}

export function createVehicleOrderDocumentAction(t: TFunction<'vehicleStock'>) {
  const openDocument: EntityActionDefinition<{ id: string }, { open: () => void | Promise<void> }> = {
    id: ENTITY_ACTION_IDS.vehicleOrderOpenDocument,
    kind: 'run',
    label: t('orders.customer.openDocument'),
    icon: FileText,
    isAllowed: (access) => can(access, 'vehicle_order.read'),
    isEnabled: () => true,
    run: (_record, { open }) => open(),
  }
  return openDocument
}
