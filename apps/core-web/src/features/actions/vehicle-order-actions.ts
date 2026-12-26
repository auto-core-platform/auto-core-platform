import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { ArrowLeft, Ban, CalendarDays, Copy, PackageCheck, Plus } from 'lucide-react'

import { can } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleOrderActionRecord = {
  id: string
  status: string
  hasVendor: boolean
}

export type VehicleOrderActionContext = {
  navigate: NavigateFunction
  markOrdered: () => void | Promise<void>
  copy: () => void | Promise<void>
  cancel: (reason: string) => void | Promise<void>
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
    confirm: {
      title: t('orders.cancelDialog.title'),
      description: t('orders.cancelDialog.description'),
      reason: { label: t('orders.cancelDialog.reason'), maxLength: 500, required: true },
      confirmLabel: t('orders.cancelDialog.submit'),
      cancelLabel: t('orders.keep'),
    },
    isAllowed: (access) => can(access, 'vehicle_order.cancel'),
    isEnabled: (record) => isOpen(record.status),
    run: (_record, { cancel: run }, input) => run(input?.reason ?? ''),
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
