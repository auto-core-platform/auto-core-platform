import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  downloadStockTransferDocument,
  type StockTransfer,
  type StockTransferDocumentKind,
} from '@/api/stock-transfers'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Downloads the packing slip / delivery note PDF; failures show a toast with the server message. */
export function useStockTransferDocumentPrint() {
  const { t } = useTranslation('inventory')
  const [printPending, setPrintPending] = useState(false)

  const printDocument = useCallback(
    async (transfer: StockTransfer, kind: StockTransferDocumentKind) => {
      setPrintPending(true)
      try {
        const blob = await downloadStockTransferDocument(transfer.id, kind)
        triggerBlobDownload(blob, `${kind}-${transfer.transferNumber}.pdf`)
      } catch (error) {
        toast.error(getErrorMessage(error, t('stockTransfers.detail.documentError')))
      } finally {
        setPrintPending(false)
      }
    },
    [t],
  )

  return { printPending, printDocument }
}
