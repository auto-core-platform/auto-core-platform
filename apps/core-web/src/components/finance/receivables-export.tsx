import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { fetchReceivablesCsv } from '@/api/receivables'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createReceivablesExportAction } from '@/features/actions/receivables-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { triggerBlobDownload } from '@/lib/download'
import type { ReceivablesFilter } from '@/lib/receivables-filter'

/** CSV download of exactly the filtered rows (the server applies the same filter as the list). */
export function ReceivablesExportButton({
  filter,
  hasItems,
  access,
}: {
  filter: ReceivablesFilter
  hasItems: boolean
  access: Access
}) {
  const { t } = useTranslation('finance')
  const [isExporting, setIsExporting] = useState(false)
  const exportCsv = async () => {
    setIsExporting(true)
    try {
      triggerBlobDownload(await fetchReceivablesCsv(filter), 'offene-posten.csv')
    } catch {
      toast.error(t('receivables.exportFailed'))
    } finally {
      setIsExporting(false)
    }
  }
  const action = createReceivablesExportAction(t)
  useActionParamOpen(ENTITY_ACTION_IDS.receivablesExportCsv, () => {
    if (action.isAllowed(access)) void exportCsv()
  })
  return (
    <RegistryActionButton
      className='min-h-11'
      action={action}
      record={{ hasItems }}
      runContext={{ exportCsv }}
      access={access}
      loading={isExporting}
    />
  )
}
