import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatCurrency } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { buildDiscountLine, discountTaxGroups, type DiscountMode, type DiscountTaxGroup } from '../bill-line-signs'
import type { PurchaseBillFormModel } from '../form-model'

const REASON_ID = 'bill-discount-reason'

/** Discount as an amount or a percent of the positions with one VAT rate; typed positive, booked as a minus line. */
export function PurchaseBillDiscountDialog({ form, onClose }: { form: PurchaseBillFormModel; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const groups = discountTaxGroups(form.lines)
  const [mode, setMode] = useState<DiscountMode>('percent')
  const [text, setText] = useState('')
  const [groupKey, setGroupKey] = useState(groups[0]?.key ?? '')
  const group = groups.find((entry) => entry.key === groupKey) ?? groups[0]
  const result = buildDiscountLine(form.lines, group, mode, text)
  const reason = result.issue ? t(`purchaseBills.form.discount.issue.${result.issue}`) : null

  const groupLabel = (entry: DiscountTaxGroup) => {
    if (entry.taxCode === 'DOMESTIC') return `${entry.taxRate} %`
    const label = t(`purchaseBills.taxCode.${entry.taxCode}`)
    // The export rate only tells two groups apart when 19 % and 7 % both occur.
    const mixed = groups.some((other) => other !== entry && other.taxCode === entry.taxCode)
    return mixed && entry.exportTaxRate ? `${label} · ${entry.exportTaxRate} %` : label
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (result.issue !== null) return
    const name = t('purchaseBills.form.quickCost.discount')
    const percent = mode === 'percent' ? ` ${formatNumber(text.trim().replace(',', '.'))} %` : ''
    form.addFreeTextLine(`${name}${percent}`, result.line)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('purchaseBills.form.quickCost.discount')}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-1">
            <Label htmlFor="bill-discount-mode">{t('purchaseBills.form.discount.mode')}</Label>
            <select
              id="bill-discount-mode"
              className={`${mobileNativeSelectClass} min-h-11 w-full`}
              value={mode}
              onChange={(event) => setMode(event.target.value as DiscountMode)}
            >
              <option value="percent">{t('purchaseBills.form.discount.percent')}</option>
              <option value="amount">{t('purchaseBills.form.discount.amount')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="bill-discount-value" className={REQUIRED_LABEL_CLASS}>
              {t(mode === 'percent' ? 'purchaseBills.form.discount.percentValue' : 'purchaseBills.form.discount.amountValue')}
            </Label>
            <Input
              id="bill-discount-value"
              inputMode="decimal"
              aria-required
              className="min-h-11"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          {group && (
            <div className="space-y-1">
              <Label htmlFor="bill-discount-tax">{t('columns.taxPercent')}</Label>
              <select
                id="bill-discount-tax"
                className={`${mobileNativeSelectClass} min-h-11 w-full`}
                value={group.key}
                onChange={(event) => setGroupKey(event.target.value)}
              >
                {groups.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {groupLabel(entry)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {t('purchaseBills.form.discount.base', { amount: formatCurrency(group.baseCents / 100) })}
              </p>
            </div>
          )}
          {result.issue === null && (
            <p role="status" className="text-sm font-medium">
              {t('purchaseBills.form.discount.preview', { amount: formatCurrency(-result.line.unitCost) })}
            </p>
          )}
          <div className="space-y-1">
            <Button
              type="submit"
              className="min-h-11 w-full"
              disabled={result.issue !== null}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            >
              {t('purchaseBills.form.discount.submit')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
