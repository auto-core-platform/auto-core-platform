import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleTaxConfirmContext = { save: () => Promise<void> }

/** Saves the tax case of a stored purchase that has none yet (AUT-3579). */
export function createVehiclePurchaseConfirmTaxAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<{ id: string; ready: boolean }, VehicleTaxConfirmContext> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePurchaseConfirmTax,
    kind: 'run',
    label: t('purchase.tax.confirm'),
    isAllowed: (access) => can(access, 'vehicle_purchase.update'),
    isEnabled: (record) => record.ready,
    whenUnavailable: 'disable',
    run: (_record, { save }) => save(),
  }
}

export type VehicleMarginWaiverRecord = { id: string; waived: boolean; pending: boolean }
export type VehicleMarginWaiverContext = { apply: (waived: boolean) => Promise<void> }

/** Waives the margin scheme for one sale, or takes the waiver back (AUT-3579). */
export function createVehicleSaleMarginWaiverAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<VehicleMarginWaiverRecord, VehicleMarginWaiverContext> {
  return {
    id: ENTITY_ACTION_IDS.vehicleSaleMarginWaiver,
    kind: 'run',
    label: t('sale.waiver.apply'),
    labelFor: (record) => t(record.waived ? 'sale.waiver.revert' : 'sale.waiver.apply'),
    isAllowed: (access) => can(access, 'vehicle_sale.update'),
    isEnabled: (record) => !record.pending,
    whenUnavailable: 'disable',
    // Only the waiver itself needs the warning; going back to the margin scheme does not.
    confirm: (record) =>
      record.waived
        ? null
        : {
            title: t('sale.waiver.title'),
            description: t('sale.waiver.warning'),
            confirmLabel: t('sale.waiver.confirm'),
          },
    run: (record, { apply }) => apply(!record.waived),
  }
}
