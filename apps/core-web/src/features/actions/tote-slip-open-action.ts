import { Printer } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'

import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** "Zettel drucken" on the order page, for Cmd+K: opens the tote slip like the page link (AUT-4092). */
export function createToteSlipOpenAction(
  label: string,
  href: string,
): EntityActionDefinition<Record<string, never>, { navigate: NavigateFunction }> {
  return {
    id: ENTITY_ACTION_IDS.workOrderToteSlip,
    kind: 'navigate',
    label,
    icon: Printer,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (_record, { navigate }) => { navigate(href) },
  }
}
