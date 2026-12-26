import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleNovaSaveContext = { save: () => Promise<void> }
export type VehicleNovaDocumentContext = { open: () => void }

/** Appends a new NoVA status to a stock car (AUT-4568). */
export function createVehicleNovaSaveAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<{ id: string; ready: boolean }, VehicleNovaSaveContext> {
  return {
    id: ENTITY_ACTION_IDS.vehicleStockSaveNova,
    kind: 'run',
    label: t('nova.save'),
    isAllowed: (access) => can(access, 'vehicle_stock.update'),
    isEnabled: (record) => record.ready,
    whenUnavailable: 'disable',
    run: (_record, { save }) => save(),
  }
}

/** Opens the proof stored with one NoVA history entry. */
export function createVehicleNovaDocumentAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<{ id: string }, VehicleNovaDocumentContext> {
  return {
    id: ENTITY_ACTION_IDS.vehicleStockOpenNovaDocument,
    kind: 'run',
    label: t('nova.openDocument'),
    isAllowed: (access) => can(access, 'vehicle_stock.read'),
    isEnabled: () => true,
    run: (_record, { open }) => open(),
  }
}
