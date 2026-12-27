import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type InventoryValueExportRecord = { hasRows: boolean }

/** CSV of the shown report; the page runs it, the palette opens the page with `?action=`. */
export function createInventoryValueExportAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<InventoryValueExportRecord, { exportCsv: () => void }> {
  return {
    id: ids.inventoryValueExportCsv,
    kind: 'run',
    label: t('value.export'),
    icon: Download,
    isAllowed: (access: Access | null | undefined) => can(access, 'stock.valuation.read'),
    isEnabled: (record) => record.hasRows,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
