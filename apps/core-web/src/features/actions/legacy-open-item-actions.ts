import { Archive, Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canCloseLegacyOpenItems, canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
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
    isAllowed: canReadLegacyOpenItems,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}

export type LegacyOpenItemsCloseRecord = { hasStock: boolean }

/** Opens the confirmation that closes a legal entity's legacy stock. */
export function createLegacyOpenItemsCloseAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<LegacyOpenItemsCloseRecord, { openClose: () => void }> {
  return {
    id: ids.legacyOpenItemsClose,
    kind: 'run',
    label: t('legacyOpenItems.close.action'),
    icon: Archive,
    isAllowed: canCloseLegacyOpenItems,
    isEnabled: (record) => record.hasStock,
    run: (_record, { openClose }) => openClose(),
  }
}
