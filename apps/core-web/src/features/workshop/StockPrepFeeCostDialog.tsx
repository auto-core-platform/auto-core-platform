import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { useSaveStockPrepFeeCosts, useStockPrepFeeLines, type StockPrepFeeLine } from '@/api/workshop/fee-costs'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { readAmount } from '@/lib/amount-input'

export interface StockPrepFeeCostDialogProps {
  orderId: string
  onClose: () => void
  /** The costs are stored: finish the order again. */
  onSaved: () => void
}

const REASON_ID = 'stock-prep-fee-cost-reason'

/** A cost the server accepts: readable and not negative. 0 counts, after a confirmation. */
function costOf(text: string | undefined): number | null {
  const amount = readAmount(text ?? '')
  return typeof amount === 'number' && amount >= 0 ? amount : null
}

function missingKey(costs: Array<number | null>, zeroConfirmed: boolean): 'cost' | 'zero' | null {
  if (costs.some((cost) => cost === null)) return 'cost'
  return costs.includes(0) && !zeroConfirmed ? 'zero' : null
}

function FeeCostForm({ orderId, lines, onClose, onSaved }: StockPrepFeeCostDialogProps & { lines: StockPrepFeeLine[] }) {
  const { t } = useTranslation('workshop')
  const save = useSaveStockPrepFeeCosts(orderId)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [zeroConfirmed, setZeroConfirmed] = useState(false)
  const costs = lines.map((line) => costOf(texts[line.lineId]))
  const missing = missingKey(costs, zeroConfirmed)
  const reason = missing ? t(`stockPrepFeeCost.missing.${missing}`) : null

  const submit = async () => {
    if (missing || save.isPending) return
    try {
      if (lines.length > 0) {
        await save.mutateAsync(lines.map((line, index) => ({ lineId: line.lineId, cost: costs[index] as number })))
      }
    } catch {
      return // shown under the fields
    }
    onClose()
    onSaved()
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {lines.map((line) => (
        <div key={line.lineId} className="space-y-2">
          <Label htmlFor={`fee-cost-${line.lineId}`} className={REQUIRED_LABEL_CLASS}>
            {line.description}
          </Label>
          <MoneyInput
            id={`fee-cost-${line.lineId}`}
            aria-required="true"
            className="min-h-11"
            value={texts[line.lineId] ?? ''}
            onValueChange={(text, edited) => {
              setTexts((current) => ({ ...current, [line.lineId]: text }))
              // A changed amount is confirmed anew; leaving a field only reformats it.
              if (edited) setZeroConfirmed(false)
            }}
          />
        </div>
      ))}
      {costs.includes(0) && (
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={zeroConfirmed} onCheckedChange={(checked) => setZeroConfirmed(checked === true)} />
          {t('stockPrepFeeCost.confirmZero')}
        </Label>
      )}
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getPermissionAwareErrorMessage(save.error, t('stockPrepFeeCost.saveFailed'))}
        </p>
      )}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onClose}>
          {t('stockPrepFeeCost.cancel')}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            type="submit"
            className="min-h-11"
            disabled={missing !== null || save.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('stockPrepFeeCost.submit')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

function FeeCostBody(props: StockPrepFeeCostDialogProps) {
  const { t } = useTranslation('workshop')
  const query = useStockPrepFeeLines(props.orderId)
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getPermissionAwareErrorMessage(query.error, t('stockPrepFeeCost.loadFailed'))}
      </p>
    )
  }
  if (!query.data) return <p className="text-sm text-muted-foreground">{t('stockPrepFeeCost.loading')}</p>
  return <FeeCostForm {...props} lines={query.data} />
}

/** AUT-4682: finishing a preparation order asks for the cost of each fee line that has none. */
export default function StockPrepFeeCostDialog(props: StockPrepFeeCostDialogProps) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('stockPrepFeeCost.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('stockPrepFeeCost.body')}</DialogDescription>
        </DialogHeader>
        <FeeCostBody {...props} />
      </DialogContent>
    </Dialog>
  )
}
