import type { TFunction } from 'i18next'
import { FileCheck2 } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type EInvoiceActivationContext = { openActivation: () => void }

/** Switching structured invoices on or off: button in the finance settings and Cmd+K. OWNER and ADMIN, like the API. */
export function createEInvoiceActivationAction(
  t: TFunction<'common'>,
): EntityActionDefinition<object, EInvoiceActivationContext> {
  return {
    id: ids.financeEInvoiceActivation,
    kind: 'dialog',
    label: t('eInvoice.activation.action'),
    searchKeywords: 'XRechnung ZUGFeRD e-invoice',
    icon: FileCheck2,
    isAllowed: (access) => can(access, 'legal_entity.update'),
    isEnabled: () => true,
    run: (_record, { openActivation }) => openActivation(),
  }
}
