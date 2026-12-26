import type { TFunction } from 'i18next'
import { Undo2 } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type AccountingExportWithdrawContext = { openWithdraw: () => void }

/** AUT-4672 "Lauf zurücknehmen": button in the run details and Cmd+K while they are open. */
export function createAccountingExportWithdrawAction(
  t: TFunction<'settings'>,
): EntityActionDefinition<object, AccountingExportWithdrawContext> {
  return {
    id: ids.accountingExportWithdraw,
    kind: 'dialog',
    label: t('accountingExport.withdraw.action'),
    searchKeywords: 'Export zurücknehmen take back run',
    icon: Undo2,
    isAllowed: (access) => can(access, 'accounting_export.create'),
    isEnabled: () => true,
    run: (_record, { openWithdraw }) => openWithdraw(),
  }
}
