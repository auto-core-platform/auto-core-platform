import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { StockTransfer } from '@/api/stock-transfers'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createStockTransferDocumentActions,
  type StockTransferDocumentActionContext,
  type StockTransferDocumentActionRecord,
} from '@/features/actions/stock-transfer-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { useStockTransferDocumentPrint } from './use-stock-transfer-document-print'

interface StockTransferDocumentButtonsProps {
  transfer: StockTransfer
  access: TransferAccess
}

/** Packing slip and delivery note buttons (header and Cmd+K); each shows only in the states it is meant for (AUT-1684). */
export function StockTransferDocumentButtons({ transfer, access }: StockTransferDocumentButtonsProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const actionAccess = useAccess()
  const { printPending, printDocument } = useStockTransferDocumentPrint()
  const actions = useMemo(() => createStockTransferDocumentActions(t), [t])
  const record: StockTransferDocumentActionRecord = useMemo(
    () => ({ ...transfer, access, printPending }),
    [access, printPending, transfer],
  )
  const runContext: StockTransferDocumentActionContext = useMemo(() => ({ printDocument }), [printDocument])

  usePublishCurrentRecordActions('stock_transfer', record, actions, runContext, actionAccess, transfer.transferNumber)

  return (
    <>
      {actions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={record}
          runContext={runContext}
          access={actionAccess}
          variant="outline"
          className="max-lg:min-h-11"
          aria-busy={printPending}
        />
      ))}
    </>
  )
}
