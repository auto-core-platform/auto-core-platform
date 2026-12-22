import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StockTransfer } from '@/api/stock-transfers'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  buildClarificationLines,
  clarificationBlocker,
  type ClarificationLine,
  type ClarificationOutcome,
} from './stock-transfer-clarification'
import { missingQty } from './stock-transfer-progress'

export type { ClarificationOutcome }

const REASON_ID = 'clarification-blocker'

interface ClarificationDialogProps {
  outcome: ClarificationOutcome
  /** Lines with an open "not arrived" quantity. */
  lines: StockTransfer['lines']
  onClose: () => void
  onConfirm: (lines: ClarificationLine[], note: string) => void
}

/** Confirms "found" or "write off": quantity per line (pre-filled with what is missing), text for a loss. */
export function StockTransferClarificationDialog({ outcome, lines, onClose, onConfirm }: ClarificationDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const writeOff = outcome === 'writeOff'
  const blocker = clarificationBlocker(outcome, lines, qtyByLine, note)
  const blockerText = blocker ? t(`inventory:stockTransfers.detail.clarification.blocker.${blocker}`) : null

  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {writeOff ? t('inventory:actions.writeOffLoss') : t('inventory:actions.foundMissing')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {writeOff
              ? t('inventory:stockTransfers.detail.clarification.writeOffEffect')
              : t('inventory:stockTransfers.detail.clarification.foundEffect')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          {lines.map((line) => (
            <div key={line.id} className="flex items-center justify-between gap-3">
              <Label htmlFor={`clarify-qty-${line.id}`} className="min-w-0 break-words">
                {line.sku ?? line.name ?? line.catalogItemId}
              </Label>
              <Input
                id={`clarify-qty-${line.id}`}
                className="h-11 w-24"
                type="number"
                min="0"
                max={missingQty(line)}
                step="0.001"
                value={qtyByLine[line.id] ?? String(missingQty(line))}
                onChange={(event) => setQtyByLine((current) => ({ ...current, [line.id]: event.target.value }))}
              />
            </div>
          ))}
          {writeOff ? (
            <div className="space-y-1">
              <Label htmlFor="clarification-note">{t('inventory:stockTransfers.detail.clarification.note')}</Label>
              <Input
                id="clarification-note"
                className="h-11"
                value={note}
                maxLength={500}
                required
                aria-required
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <div className="space-y-1">
            <AlertDialogAction
              className="min-h-11 w-full"
              disabled={blocker !== null}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, blockerText)}
              onClick={() => onConfirm(buildClarificationLines(lines, qtyByLine), note.trim())}
            >
              {writeOff
                ? t('inventory:actions.writeOffLoss')
                : t('inventory:stockTransfers.detail.clarification.confirmFound')}
            </AlertDialogAction>
            <DisabledReason id={REASON_ID} reason={blockerText} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
