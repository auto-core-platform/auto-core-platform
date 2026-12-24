import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { fetchPaymentJournalCsv } from '@/api/payment-journal'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createPaymentJournalExportAction } from '@/features/actions/payment-journal-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { triggerBlobDownload } from '@/lib/download'
import type { PaymentJournalFilter } from '@/lib/payment-journal-filter'

/** CSV download of the whole filter (the server applies the same filter as the list). */
export function PaymentJournalExportButton({
  filter,
  hasItems,
  access,
}: {
  filter: PaymentJournalFilter
  hasItems: boolean
  access: Access
}) {
  const { t } = useTranslation('finance')
  const [isExporting, setIsExporting] = useState(false)
  const exportCsv = async () => {
    setIsExporting(true)
    try {
      triggerBlobDownload(await fetchPaymentJournalCsv(filter), 'zahlungsjournal.csv')
    } catch {
      toast.error(t('paymentJournal.exportFailed'))
    } finally {
      setIsExporting(false)
    }
  }
  const action = createPaymentJournalExportAction(t)
  useActionParamOpen(ENTITY_ACTION_IDS.paymentJournalExportCsv, () => {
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
