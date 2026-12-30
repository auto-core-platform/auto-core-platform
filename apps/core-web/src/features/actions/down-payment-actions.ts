import { HandCoins } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type DownPaymentRequestContext = { openRequest: () => void }

/** Asks the customer of an order for money before the work (AUT-3338): the card button and Cmd+K. */
export function createDownPaymentRequestAction(
  t: TFunction<'sales'>,
  blockedReason?: string,
): EntityActionDefinition<object, DownPaymentRequestContext> {
  return {
    id: ids.downPaymentRequest,
    kind: 'dialog',
    icon: HandCoins,
    label: t('downPayments.request'),
    searchKeywords: t('downPayments.searchKeywords'),
    isAllowed: (access) => can(access, 'invoice.issue'),
    isEnabled: () => !blockedReason,
    whenUnavailable: 'disable',
    unavailableReason: () => blockedReason,
    run: (_record, { openRequest }) => openRequest(),
  }
}
