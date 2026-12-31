import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { fetchSupplierEInvoiceFile, type SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSupplierEInvoiceDownloadActions,
  type SupplierEInvoiceDownloadContext,
  type SupplierEInvoiceDownloadRecord,
} from '@/features/actions/supplier-e-invoice-actions'
import { usePublishCurrentRecordActions, usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

type Receipt = Pick<SupplierEInvoiceDetail, 'id' | 'filename' | 'mediaType' | 'hasXml'>

/** Original as received and its XML; a file that is XML itself has only one download. */
function useEInvoiceDownloads(receipt: Receipt, recordId: string) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { id, filename } = receipt
  const hasXml = receipt.hasXml && receipt.mediaType === 'application/pdf'
  const definitions = useMemo(() => {
    const { original, xml } = createSupplierEInvoiceDownloadActions(t)
    return [original, xml]
  }, [t])
  const record = useMemo<SupplierEInvoiceDownloadRecord>(() => ({ id: recordId, hasXml }), [recordId, hasXml])
  const context = useMemo<SupplierEInvoiceDownloadContext>(
    () => ({
      download: async (file) => {
        try {
          const name = file === 'xml' ? `${filename.replace(/\.pdf$/i, '')}.xml` : filename
          triggerBlobDownload(await fetchSupplierEInvoiceFile(id, file), name)
        } catch (error) {
          toast.error(getErrorMessage(error, t('purchaseBills.eInvoice.actions.downloadFailed')))
        }
      },
    }),
    [t, id, filename],
  )
  return { definitions, record, context, access }
}

function DownloadButtons({ definitions, record, context, access }: ReturnType<typeof useEInvoiceDownloads>) {
  return (
    <div className="flex flex-wrap gap-2">
      {definitions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={record}
          runContext={context}
          access={access}
          variant="outline"
          className="min-h-11"
        />
      ))}
    </div>
  )
}

/** Downloads on the page of a bill; Cmd+K offers them for this bill. */
export function BillEInvoiceDownloads({
  billId,
  billNumber,
  receipt,
}: {
  billId: string
  billNumber: string
  receipt: Receipt
}) {
  const downloads = useEInvoiceDownloads(receipt, billId)
  const { definitions, record, context, access } = downloads
  usePublishCurrentRecordActions('purchase_bill', record, definitions, context, access, billNumber)
  return <DownloadButtons {...downloads} />
}

/** Downloads in the review dialog: no bill is open, so Cmd+K offers them as page actions. */
export function ReviewEInvoiceDownloads({ receipt }: { receipt: Receipt }) {
  const downloads = useEInvoiceDownloads(receipt, receipt.id)
  const { definitions, record, context, access } = downloads
  usePublishPageActions(definitions, record, context, access)
  return <DownloadButtons {...downloads} />
}
