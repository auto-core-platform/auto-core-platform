import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StockTransfer, ReturnStockTransferPayload } from '@/api/stock-transfers'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { formatNumber } from '@/lib/format'

export type ReturnReason = ReturnStockTransferPayload['reason']

export const RETURN_REASONS: readonly ReturnReason[] = [
  'TRANSPORT_DAMAGE',
  'NOT_ARRIVED',
  'WRONG_DELIVERY',
]

interface ReturnLine {
  id: string
  returnQty: number
}

interface StockTransferReturnDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  transfer: StockTransfer
  lines: ReturnLine[]
  onConfirm: (reason: ReturnReason) => void
}

/** Confirmation of a return: summary per line and a mandatory reason (AUT-1677). */
export function StockTransferReturnDialog({
  open,
  onOpenChange,
  transfer,
  lines,
  onConfirm,
}: StockTransferReturnDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const [picked, setReason] = useState<ReturnReason | null>(null)
  // A transfer that was already returned once keeps its reason: further returns must use the same one.
  const lockedReason = transfer.returnReason ?? null
  const reason = lockedReason ?? picked
  const blocked = reason ? null : t('inventory:stockTransfers.detail.returnDialog.reasonRequired')
  const labelFor = (id: string) => {
    const line = transfer.lines.find((candidate) => candidate.id === id)
    return line?.sku ?? line?.name ?? id
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setReason(null)
        onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="flex items-center gap-1">
            <AlertDialogTitle>{t('inventory:stockTransfers.detail.returnDialog.title')}</AlertDialogTitle>
            <InfoHint label={t('inventory:stockTransfers.detail.returnDialog.hintLabel')}>
              {t('inventory:stockTransfers.detail.returnDialog.effect')}
            </InfoHint>
          </div>
          <AlertDialogDescription className="sr-only">
            {t('inventory:stockTransfers.detail.returnDialog.effect')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="space-y-1 text-sm" data-testid="return-summary">
          {lines.map((line) => (
            <li key={line.id} className="flex justify-between gap-4">
              <span className="break-words">{labelFor(line.id)}</span>
              <span className="font-medium">{formatNumber(line.returnQty)}</span>
            </li>
          ))}
        </ul>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">
            {t('inventory:stockTransfers.detail.returnDialog.reasonLegend')}
          </legend>
          {RETURN_REASONS.map((value) => (
            <label key={value} className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="radio"
                name="return-reason"
                className="h-4 w-4"
                checked={reason === value}
                disabled={lockedReason !== null && lockedReason !== value}
                onChange={() => setReason(value)}
              />
              {t(`inventory:stockTransfers.detail.returnReasons.${value}`)}
            </label>
          ))}
        </fieldset>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
          <div className="flex flex-col gap-1 sm:items-end">
            <AlertDialogAction
              className="max-sm:min-h-11"
              disabled={!reason}
              aria-describedby={disabledReasonDescribedBy('return-confirm-reason', blocked)}
              onClick={() => reason && onConfirm(reason)}
            >
              {t('inventory:stockTransfers.detail.returnDialog.confirm')}
            </AlertDialogAction>
            <DisabledReason id="return-confirm-reason" reason={blocked} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
