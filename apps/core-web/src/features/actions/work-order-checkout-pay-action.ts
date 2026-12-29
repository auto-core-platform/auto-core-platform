import { Banknote } from 'lucide-react'

import { canInvoiceWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** AUT-4738: invoice, payment and handover in one dialog; offered by the page, which knows which label applies. */
export function createWorkOrderCheckoutPayAction(
  label: string,
): EntityActionDefinition<{ id: string }, { run: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.workOrderCheckoutAndPay,
    kind: 'dialog',
    label,
    icon: Banknote,
    isAllowed: canInvoiceWorkshopOrder,
    isEnabled: () => true,
    run: (_order, { run }) => run(),
  }
}
