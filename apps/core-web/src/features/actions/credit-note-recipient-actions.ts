import type { TFunction } from 'i18next'
import { UserPen } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type CreditNoteRecipientContext = { openRecipient: () => void }

/** AUT-4541: another invoice recipient for the deliveries that a billing error opened again; `billable`: one is still open. */
export function createCreditNoteChangeRecipientAction(
  t: TFunction<'finance'>,
  billable: boolean,
): EntityActionDefinition<{ id: string }, CreditNoteRecipientContext> {
  return {
    id: ENTITY_ACTION_IDS.creditNoteChangeRecipient,
    kind: 'dialog',
    label: t('creditNotes.detail.changeRecipient.action'),
    icon: UserPen,
    isAllowed: (access) => can(access, 'invoice.collective.issue'),
    isEnabled: () => billable,
    run: (_record, { openRecipient }) => openRecipient(),
  }
}
