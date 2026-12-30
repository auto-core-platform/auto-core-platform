import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { fetchSupplierEInvoiceFile, type SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSupplierEInvoiceDownloadActions } from '@/features/actions/supplier-e-invoice-actions'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Original as received and its XML; a file that is XML itself has only one download. */
export function EInvoiceDownloads({
  receipt,
}: {
  receipt: Pick<SupplierEInvoiceDetail, 'id' | 'filename' | 'mediaType' | 'hasXml'>
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { original, xml } = useMemo(() => createSupplierEInvoiceDownloadActions(t), [t])
  const record = { hasXml: receipt.hasXml && receipt.mediaType === 'application/pdf' }
  const context = {
    download: async (file: 'original' | 'xml') => {
      try {
        const name = file === 'xml' ? `${receipt.filename.replace(/\.pdf$/i, '')}.xml` : receipt.filename
        triggerBlobDownload(await fetchSupplierEInvoiceFile(receipt.id, file), name)
      } catch (error) {
        toast.error(getErrorMessage(error, t('purchaseBills.eInvoice.actions.downloadFailed')))
      }
    },
  }
  return (
    <div className="flex flex-wrap gap-2">
      {[original, xml].map((action) => (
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
