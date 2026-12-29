import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { PayerChangePreview, PayerPriceLine } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatCurrency } from '@/lib/format'
import { formatUnitPrice } from '@/lib/unit-price'

export type PayerPricesDialogProps = {
  preview: PayerChangePreview
  /** Old and new payer as shown to the user, e.g. "Kunde" and "Garantie". */
  from: string
  to: string
  pending: boolean
  onTake: (recalculateManual: boolean) => void
  onKeep: () => void
  onCancel: () => void
}

function PriceLines({ lines, testId }: { lines: PayerPriceLine[]; testId: string }) {
  const { t } = useTranslation('workshop')
  const price = (unitPrice: string, discount: string | null) =>
    discount
      ? `${formatUnitPrice(unitPrice)} ${t('payerPrices.discount', { percent: Number(discount) })}`
      : formatUnitPrice(unitPrice)
  return (
    <ul className="divide-y" data-testid={testId}>
      {lines.map((line) => (
        <li key={line.lineId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5">
          <span className="min-w-0 break-words">{line.description}</span>
          <span className="ml-auto whitespace-nowrap tabular-nums">
            <span className="text-muted-foreground">{price(line.oldUnitPrice, line.oldDiscountPercent)}</span>
            {' → '}
            <span className="font-semibold">{price(line.newUnitPrice, line.newDiscountPercent)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** AUT-4749: old and new price per line before the payer is changed. */
export function PayerPricesDialog({ preview, from, to, pending, onTake, onKeep, onCancel }: PayerPricesDialogProps) {
  const { t } = useTranslation(['workshop', 'common'])
  const [recalculateManual, setRecalculateManual] = useState(false)
  const automatic = preview.lines.filter((line) => !line.manual)
  const manual = preview.lines.filter((line) => line.manual)
  const takeRef = useRef<HTMLButtonElement>(null)
  const questionId = useId()
  const newTotal = recalculateManual ? preview.newTotalWithManual : preview.newTotal

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? undefined : onCancel())}>
      <DialogContent
        aria-describedby={questionId}
        onOpenAutoFocus={(event) => {
          // Taking the new prices is the preselected answer.
          event.preventDefault()
          takeRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('workshop:payerPrices.title', { from, to })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p id={questionId}>{t('workshop:payerPrices.question', { to })}</p>
          {automatic.length > 0 ? <PriceLines lines={automatic} testId="payer-prices-lines" /> : null}
          {preview.unresolved.length > 0 ? (
            <div className="space-y-1" data-testid="payer-prices-unresolved">
              <p className="font-semibold">{t('workshop:payerPrices.unresolvedTitle')}</p>
              <ul className="divide-y">
                {preview.unresolved.map((line) => (
                  <li key={line.lineId} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                    <span className="min-w-0 break-words">{line.description}</span>
                    <span className="ml-auto whitespace-nowrap tabular-nums">{formatUnitPrice(line.unitPrice)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {manual.length > 0 ? (
            <div className="space-y-1">
              <p className="font-semibold">{t('workshop:payerPrices.manualTitle')}</p>
              <PriceLines lines={manual} testId="payer-prices-manual" />
              <label className="flex min-h-11 items-center gap-2">
                <Checkbox
                  checked={recalculateManual}
                  onCheckedChange={(checked) => setRecalculateManual(checked === true)}
                />
                {t('workshop:payerPrices.recalculate')}
              </label>
            </div>
          ) : null}
          <p className="flex justify-between gap-3 border-t pt-2 font-semibold tabular-nums">
            <span>{t('workshop:payerPrices.total')}</span>
            <span data-testid="payer-prices-total">
              {formatCurrency(Number(preview.oldTotal))} → {formatCurrency(Number(newTotal))}
            </span>
          </p>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="min-h-11" disabled={pending} onClick={onCancel}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={onKeep}>
            {t('workshop:payerPrices.keep')}
          </Button>
          <Button ref={takeRef} type="button" className="min-h-11" disabled={pending} onClick={() => onTake(recalculateManual)}>
            {t('workshop:payerPrices.take')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
