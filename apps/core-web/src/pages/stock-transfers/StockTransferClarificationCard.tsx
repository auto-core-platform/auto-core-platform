import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { StockTransfer } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createStockTransferClarificationActions,
  type StockTransferClarificationActionContext,
  type StockTransferClarificationActionRecord,
} from '@/features/actions/stock-transfer-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatNumber } from '@/lib/format'
import { StockTransferClarificationDialog, type ClarificationOutcome } from './StockTransferClarificationDialog'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { missingQty } from './stock-transfer-progress'
import { useClarificationResolve } from './use-stock-transfer-clarification'
import type { TransferLineError } from './use-stock-transfer-detail'

interface ClarificationCardProps {
  transfer: StockTransfer
  access: TransferAccess
  setLineError: (error: TransferLineError | null) => void
}

/** Open "not arrived" quantities of a shipped transfer with the two ways to resolve them (AUT-3542). */
export function StockTransferClarificationCard(props: ClarificationCardProps) {
  const open = props.transfer.lines.filter((line) => missingQty(line) > 0)
  if (props.transfer.status !== 'SHIPPED' || open.length === 0) return null
  return <OpenClarification {...props} />
}

function OpenClarification({ transfer, access, setLineError }: ClarificationCardProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const viewerAccess = useAccess()
  const [outcome, setOutcome] = useState<ClarificationOutcome | null>(null)
  const { pending, resolve } = useClarificationResolve(transfer, setLineError)
  const [foundAction, writeOffAction] = useMemo(() => createStockTransferClarificationActions(t), [t])
  const record: StockTransferClarificationActionRecord = useMemo(
    () => ({ ...transfer, access, resolvePending: pending }),
    [transfer, access, pending],
  )
  const runContext: StockTransferClarificationActionContext = useMemo(
    () => ({ openFoundDialog: () => setOutcome('found'), openWriteOffDialog: () => setOutcome('writeOff') }),
    [],
  )
  usePublishCurrentRecordActions(
    'stock_transfer',
    record,
    [foundAction, writeOffAction],
    runContext,
    viewerAccess,
    transfer.transferNumber,
  )
  const source = transfer.fromSiteName ?? t('inventory:stockTransfers.detail.switchToSourceSiteFallback')
  const open = transfer.lines.filter((line) => missingQty(line) > 0)

  return (
    <Card data-testid="transfer-clarification">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle className="text-base font-semibold">
            {t('inventory:stockTransfers.detail.clarification.title')}
          </CardTitle>
          <InfoHint label={t('inventory:stockTransfers.detail.clarification.hintLabel')}>
            {t('inventory:stockTransfers.detail.clarification.effect', { site: source })}
          </InfoHint>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="space-y-1">
          {open.map((line) => (
            <li key={line.id} className="break-words">
              {t('inventory:stockTransfers.detail.clarification.line', {
                qty: formatNumber(missingQty(line)),
                label: line.sku ?? line.name ?? line.catalogItemId,
              })}
            </li>
          ))}
        </ul>
        {access.canResolveClarification ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <RegistryActionButton
              action={foundAction}
              record={record}
              runContext={runContext}
              access={viewerAccess}
              variant="default"
              className="h-auto min-h-11 whitespace-normal"
              loading={pending}
            />
            <RegistryActionButton
              action={writeOffAction}
              record={record}
              runContext={runContext}
              access={viewerAccess}
              variant="outline"
              className="min-h-11"
            />
          </div>
        ) : (
          <p className="text-muted-foreground">
            {t('inventory:stockTransfers.detail.clarification.waiting', { site: source })}
          </p>
        )}
      </CardContent>
      {outcome ? (
        <StockTransferClarificationDialog
          outcome={outcome}
          lines={open}
          onClose={() => setOutcome(null)}
          onConfirm={(lines, note) => void resolve(outcome, lines, note)}
        />
      ) : null}
    </Card>
  )
}
