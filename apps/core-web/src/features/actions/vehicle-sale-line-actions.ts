import type { TFunction } from 'i18next'
import { Pencil, Plus, Trash2 } from 'lucide-react'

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
  return { add, edit, remove }
}
