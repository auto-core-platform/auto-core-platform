import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import type { InventoryValueReport } from '@/api/inventory-value'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createInventoryValueExportAction } from '@/features/actions/inventory-value-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { buildInventoryValueCsv } from '@/features/inventory/inventory-value-csv'
import { downloadCsv } from '@/lib/csv'

export function InventoryValueExportButton({ report, access }: { report: InventoryValueReport | undefined; access: Access }) {
  const { t } = useTranslation('inventory')
  const exportCsv = () => {
    if (report) downloadCsv(buildInventoryValueCsv(report, t), `${t('value.fileName')}-${report.date}.csv`)
  }
  const action = createInventoryValueExportAction(t)
  // Waits for the report, so a palette run on a freshly opened page is not lost.
  useActionParamOpen(report ? ENTITY_ACTION_IDS.inventoryValueExportCsv : [], () => {
    if (action.isAllowed(access)) exportCsv()
  })
  return (
    <RegistryActionButton
      className='min-h-11'
      action={action}
      record={{ hasRows: (report?.rows.length ?? 0) > 0 }}
      runContext={{ exportCsv }}
      access={access}
    />
  )
}
