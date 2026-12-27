import type { TFunction } from 'i18next'
import { Check, Pencil, Percent, Plus, Trash2, Wrench } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleSaleLineActionRecord = {
  /** The sale for adding, the position for changing and removing. */
  id: string
  canChange: boolean
  /** The position's description and whether removing it takes a discount along. */
  name?: string
  hasDiscount?: boolean
}

export type VehicleSaleLineRunContext = {
  openAdd: () => void
  openEdit: (lineId: string) => void
  remove: (lineId: string) => void
  createInternalOrder: () => void
  openAddNova: () => void
  confirmNova: () => void
}

type Definition = EntityActionDefinition<VehicleSaleLineActionRecord, VehicleSaleLineRunContext>

/** Positions of a draft vehicle sale (AUT-4545): the page buttons and Cmd+K share these. */
export function createVehicleSaleLineActions(t: TFunction<'vehicleStock'>) {
  const shared = {
    isAllowed: (access: Parameters<Definition['isAllowed']>[0]) => can(access, 'vehicle_sale.update'),
    isEnabled: (record: VehicleSaleLineActionRecord) => record.canChange,
    whenUnavailable: 'disable' as const,
  }
  const add: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleAddLine,
    kind: 'dialog',
    label: t('sale.lines.add'),
    icon: Plus,
    run: (_record, context) => context.openAdd(),
  }
  const edit: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleEditLine,
    kind: 'dialog',
    label: t('sale.lines.edit'),
    icon: Pencil,
    run: (record, context) => context.openEdit(record.id),
  }
  const remove: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleRemoveLine,
    kind: 'run',
    label: t('sale.lines.remove'),
    icon: Trash2,
    destructive: true,
    confirm: (record) =>
      record.hasDiscount
        ? {
            title: t('sale.lines.removeAria', { name: record.name }),
            description: t('sale.lines.removeWithDiscount'),
            confirmLabel: t('sale.lines.remove'),
          }
        : null,
    run: (record, context) => context.remove(record.id),
  }
  // AUT-4551: one internal order for all accessories and fitting of the car.
  const createInternalOrder: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleCreateInternalOrder,
    kind: 'run',
    label: t('sale.lines.internalOrder.create'),
    searchKeywords: 'werkstatt montage zubehör workshop fitting accessories',
    icon: Wrench,
    run: (_record, context) => context.createInternalOrder(),
  }
  // AUT-4555: the NoVA position, and keeping its amount after the sale changed.
  const addNova: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleAddNova,
    kind: 'dialog',
    label: t('sale.nova.add'),
    searchKeywords: 'nova normverbrauchsabgabe',
    icon: Percent,
    run: (_record, context) => context.openAddNova(),
  }
  const confirmNova: Definition = {
    ...shared,
    id: ENTITY_ACTION_IDS.vehicleSaleConfirmNova,
    kind: 'run',
    label: t('sale.nova.keep'),
    searchKeywords: 'nova prüfen check',
    icon: Check,
    run: (_record, context) => context.confirmNova(),
  }
  return { add, edit, remove, createInternalOrder, addNova, confirmNova }
}
