import type { TFunction } from 'i18next'
import { canManageVehicleParties } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type OldPayersContext = { onEnd: () => void }

/** Bulk "Zahler beenden" on the list of old payers (AUT-4697). */
export function createOldPayerActions(t: TFunction<'vehicles'>) {
  const end = {
    id: ids.vehicleOldPayersEnd,
    kind: 'run',
    label: t('oldPayers.end'),
    isAllowed: canManageVehicleParties,
    isEnabled: (count) => count > 0,
    confirm: {
      title: t('oldPayers.confirmTitle'),
      description: t('oldPayers.confirm'),
      confirmLabel: t('oldPayers.end'),
    },
    run: (_count, { onEnd }) => onEnd(),
  } satisfies EntityActionDefinition<number, OldPayersContext>
  return { end }
}
