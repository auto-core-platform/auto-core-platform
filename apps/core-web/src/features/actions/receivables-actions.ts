import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canReadReceivables } from '@/lib/receivables-access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type ReceivablesExportRecord = { hasItems: boolean }

/** CSV of the filtered open items; the page runs it, the palette opens the page with `?action=`. */
export function createReceivablesExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<ReceivablesExportRecord, { exportCsv: () => Promise<void> | void }> {
  return {
    id: ids.receivablesExportCsv,
    kind: 'run',
    label: t('receivables.export'),
    icon: Download,
    isAllowed: canReadReceivables,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
