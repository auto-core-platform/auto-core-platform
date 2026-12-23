import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type RevenueExportRecord = { hasDocuments: boolean }

/** CSV of the documents of the shown period; the page runs it, `?action=` opens it from the palette. */
export function createRevenueExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<RevenueExportRecord, { exportCsv: () => void }> {
  return {
    id: ids.revenueExportCsv,
    kind: 'run',
    label: t('revenue.export'),
    icon: Download,
    isAllowed: (access) => can(access, 'finance.revenue_report.read'),
    isEnabled: (record) => record.hasDocuments,
    whenUnavailable: 'disable',
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
