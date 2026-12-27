import type { TFunction } from 'i18next'
import { Printer } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type ClosingContext = { run: () => void }
export type ClosingDefinition = EntityActionDefinition<object, ClosingContext>
type Permission = Parameters<typeof can>[1]

/** AUT-4491: the buttons inside the closing views: print, explain, cancel an own unfinished payment. */
export function createClosingActions(t: TFunction<'finance'>) {
  const action = (id: string, label: string, permission: Permission): ClosingDefinition => ({
    id,
    kind: 'run',
    label,
    isAllowed: (access) => can(access, permission),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  })
  const print = (id: string, label: string) => ({ ...action(id, label, 'cash_register.closing.create'), icon: Printer })
  return {
    printClosing: print(ENTITY_ACTION_IDS.cashClosingPrint, t('closing.print')),
    printReport: print(ENTITY_ACTION_IDS.cashReportPrint, t('closing.printReport')),
    explainTerminal: action(ENTITY_ACTION_IDS.cashClosingExplain, t('closing.explain'), 'cash_register.closing.create'),
    cancelPayment: action(ENTITY_ACTION_IDS.cashClosingCancelPayment, t('closing.cancelPayment'), 'cash_register.payment.take'),
  }
}
