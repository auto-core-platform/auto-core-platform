import type { TFunction } from 'i18next'
import { LockOpen } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type FinancePeriodUnlockContext = { openUnlock: () => void }

/** "Periode entsperren": button at the lock date and Cmd+K. OWNER and ADMIN only, like the API. */
export function createFinancePeriodUnlockAction(
  t: TFunction<'settings'>,
): EntityActionDefinition<object, FinancePeriodUnlockContext> {
  return {
    id: ids.financePeriodUnlock,
    kind: 'dialog',
    label: t('finance.unlock.action'),
    searchKeywords: 'Sperrdatum Fiskalsperre lock date',
    icon: LockOpen,
    isAllowed: (access) => can(access, 'finance.settings.update'),
    isEnabled: () => true,
    run: (_record, { openUnlock }) => openUnlock(),
  }
}
