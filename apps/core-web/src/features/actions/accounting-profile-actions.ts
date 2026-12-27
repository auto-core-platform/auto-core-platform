import type { TFunction } from 'i18next'
import { Copy } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type CopySource = { id: string; name: string; copy: () => void }

export const copyMappingsActionId = (sourceId: string) =>
  `${ENTITY_ACTION_IDS.legalEntityCopyAccountingMappings}.${sourceId}`

/** One child per company of the same country whose accounting mappings can be taken over (AUT-3399). */
export function createCopyAccountingMappingsActions(
  t: TFunction<'settings'>,
  sources: CopySource[],
): EntityActionDefinition<object, object>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.legalEntityCopyAccountingMappings,
      kind: 'run',
      label: t('legalEntities.profile.copy.palette'),
      icon: Copy,
      isAllowed: (access) => can(access, 'legal_entity.accounting_profile.update'),
      isEnabled: () => true,
      children: sources.map((source) => ({
        id: copyMappingsActionId(source.id),
        label: t('legalEntities.profile.copy.action', { name: source.name }),
        run: source.copy,
      })),
      run: () => undefined,
    },
  ]
}
