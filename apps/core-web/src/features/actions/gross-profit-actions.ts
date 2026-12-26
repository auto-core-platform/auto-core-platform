import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type GrossProfitExportRecord = { loaded: boolean }

/** CSV of the shown rows; the page button and Strg+K run it, `?action=` too. */
export function createGrossProfitExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<GrossProfitExportRecord, { exportCsv: () => void }> {
  return {
    id: ids.grossProfitExportCsv,
    kind: 'run',
    label: t('grossProfit.export'),
    icon: Download,
    isAllowed: (access) => can(access, 'finance.gross_profit.read'),
    isEnabled: (record) => record.loaded,
    whenUnavailable: 'disable',
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
