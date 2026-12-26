import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canReadReceivables } from '@/lib/receivables-access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type RecapitulativeStatementExportRecord = { hasItems: boolean }

/** AUT-3330: CSV of the shown months; the page runs it, the palette opens the page with `?action=`. */
export function createRecapitulativeStatementExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<RecapitulativeStatementExportRecord, { exportCsv: () => Promise<void> | void }> {
  return {
    id: ids.recapitulativeStatementExportCsv,
    kind: 'run',
    label: t('recapitulativeStatement.export'),
    icon: Download,
    isAllowed: canReadReceivables,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
