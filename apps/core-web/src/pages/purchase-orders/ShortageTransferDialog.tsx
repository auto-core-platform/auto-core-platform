import { useTranslation } from 'react-i18next'
import { StockTransferCreateDialog } from '@/pages/stock-transfers/StockTransferCreateDialog'
import { ShortageOpenTransfers } from './ShortageOpenTransfers'
import { shortageTransferPrefill, useRequestShortageTransfer, type ShortageTransferTarget } from './use-shortage-transfer'

/** The stock transfer dialog, prefilled from a shortage line, with a hint on transfers that are already open. */
export function ShortageTransferDialog({ target, onClose }: { target: ShortageTransferTarget; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const request = useRequestShortageTransfer()
  const { openTransfers } = target.shortage
  return (
    <StockTransferCreateDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onCreate={(input) => void request(input)}
      prefill={shortageTransferPrefill(target)}
      notice={
        openTransfers.length > 0 ? (
          <div role="status" className="rounded-md border border-border p-3 text-sm" data-testid="transfer-already-open">
            <p className="font-medium">{t('shortages.transferAlreadyOpen')}</p>
            <ShortageOpenTransfers transfers={openTransfers} />
          </div>
        ) : null
      }
    />
  )
}
