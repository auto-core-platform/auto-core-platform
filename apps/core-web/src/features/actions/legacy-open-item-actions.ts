import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type LegacyOpenItemsExportRecord = { hasItems: boolean }

/** CSV export of the filtered legacy open items; the page runs it, the palette opens the page with `?action=`. */
export function createLegacyOpenItemsExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<LegacyOpenItemsExportRecord, { exportCsv: () => Promise<void> | void }> {
  return {
    id: ids.legacyOpenItemsExportCsv,
    kind: 'run',
    label: t('legacyOpenItems.export'),
    icon: Download,
    isAllowedForRole: canReadLegacyOpenItems,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
