import type { TFunction } from 'i18next'
import { CheckCircle2, ClipboardCheck, Euro, Pencil, Save, Wrench } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type ArrivalSaveRecord = { saving: boolean; photoPending: boolean }

/** The two ways to finish the check: everything fine in one tap, or with the findings. */
export function createArrivalSaveActions(t: TFunction<'vehicleStock'>) {
  const define = (id: string, label: string, icon: typeof Save): EntityActionDefinition<ArrivalSaveRecord, { save: () => void }> => ({
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: (access) => can(access, 'vehicle_stock.update'),
    isEnabled: (record) => !record.saving && !record.photoPending,
    whenUnavailable: 'disable',
    run: (_record, { save }) => save(),
  })
  return {
    saveOk: define(ENTITY_ACTION_IDS.vehicleArrivalSaveOk, t('arrival.allOk'), CheckCircle2),
    save: define(ENTITY_ACTION_IDS.vehicleArrivalSave, t('arrival.save'), Save),
  }
}

export type ArrivalStatusRecord = { id: string; blocked: boolean; repairOrderId: string | null }

export type ArrivalStatusContext = { clear: () => void; repair: () => void }

export function createArrivalStatusActions(t: TFunction<'vehicleStock'>) {
  const clear: EntityActionDefinition<ArrivalStatusRecord, ArrivalStatusContext> = {
    id: ENTITY_ACTION_IDS.vehicleArrivalClear,
    kind: 'run',
    label: t('arrival.clear'),
    icon: ClipboardCheck,
    confirm: {
      title: t('arrival.clearTitle'),
      description: t('arrival.clearDescription'),
      confirmLabel: t('arrival.clear'),
      cancelLabel: t('arrival.keep'),
    },
    isAllowed: (access) => can(access, 'vehicle_stock.update'),
    isEnabled: (record) => record.blocked,
    run: (_record, context) => context.clear(),
  }
  const repair: EntityActionDefinition<ArrivalStatusRecord, ArrivalStatusContext> = {
    id: ENTITY_ACTION_IDS.vehicleArrivalRepairOrder,
    kind: 'run',
    label: t('arrival.repairOrder'),
    icon: Wrench,
    isAllowed: (access) => can(access, 'vehicle_stock.update') && can(access, 'workshop.order.create'),
    isEnabled: (record) => record.blocked && record.repairOrderId === null,
    run: (_record, context) => context.repair(),
  }
  return { clear, repair }
}

export type TransportClaimRecord = { id: string; refunded: boolean }

export type TransportClaimContext = { edit: (claimId: string) => void; refund: (claimId: string) => void }

export function createTransportClaimActions(t: TFunction<'vehicleStock'>) {
  const edit: EntityActionDefinition<TransportClaimRecord, TransportClaimContext> = {
    id: ENTITY_ACTION_IDS.transportClaimEdit,
    kind: 'dialog',
    label: t('arrival.claims.edit'),
    icon: Pencil,
    isAllowed: (access) => can(access, 'vehicle_stock.update'),
    isEnabled: () => true,
    run: (record, context) => context.edit(record.id),
  }
  const refund: EntityActionDefinition<TransportClaimRecord, TransportClaimContext> = {
    id: ENTITY_ACTION_IDS.transportClaimRefund,
    kind: 'dialog',
    label: t('arrival.claims.refund'),
    icon: Euro,
    isAllowed: (access) => can(access, 'vehicle_stock.cost.create'),
    isEnabled: (record) => !record.refunded,
    run: (record, context) => context.refund(record.id),
  }
  return { edit, refund }
}
