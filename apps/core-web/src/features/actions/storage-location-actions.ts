import type { TFunction } from 'i18next'
import { Printer } from 'lucide-react'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** Row action of a storage bin in the settings tree; printing changes nothing, so every reader of the tab has it. */
export function createStorageLocationPrintLabelAction(
  t: TFunction<'settings'>,
): EntityActionDefinition<{ id: string }, { run: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.storageLocationPrintLabel,
    kind: 'dialog',
    label: t('storageLocations.printLabel'),
    icon: Printer,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (_record, { run }) => run(),
  }
}
