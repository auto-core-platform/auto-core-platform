import type { TFunction } from 'i18next'
import { RefreshCw } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type ReplaceFooterContext = { replaceFooter: () => void }

/** "Durch aktuelle Angaben ersetzen": notice button and Cmd+K. It changes what documents print. */
export function createReplaceFooterAction(
  t: TFunction<'settings'>,
): EntityActionDefinition<object, ReplaceFooterContext> {
  return {
    id: ids.documentBrandingReplaceFooter,
    kind: 'run',
    label: t('documentBranding.footerStale.replace'),
    searchKeywords: 'Briefpapier Fußtext Adresse footer letterhead',
    icon: RefreshCw,
    isAllowed: (access) => can(access, 'document_branding.confirm'),
    isEnabled: () => true,
    run: (_record, { replaceFooter }) => replaceFooter(),
  }
}
