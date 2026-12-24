import { useTranslation } from 'react-i18next'

import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { DiscountUnit } from '@/lib/credit-note-discount'
import { formatCurrency } from '@/lib/utils'

export type CreditDiscountTotal = {
  unit: DiscountUnit
  text: string
  cleared: boolean
  error: string | null
  /** Set when the entered gross cannot be hit to the cent; the gross that will be credited instead. */
  inexactGross: number | null
  type: (text: string) => void
  changeUnit: (unit: DiscountUnit) => void
}

const UNIT_LABELS = [
  ['GROSS', 'creditNotes.createDialog.unitGross'],
  ['NET', 'creditNotes.createDialog.unitNet'],
  ['PERCENT', 'creditNotes.createDialog.unitPercent'],
] as const

/** One discount for the whole invoice, entered in gross euros, net euros or percent. */
export function CreateCreditNoteDiscountField({ total }: { total: CreditDiscountTotal }) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Label htmlFor="credit-total-discount">{t('creditNotes.createDialog.totalDiscount')}</Label>
        <InfoHint label={t('creditNotes.createDialog.discountInfoLabel')}>
          {t('creditNotes.createDialog.discountInfoText')}
        </InfoHint>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="credit-total-discount"
          inputMode="decimal"
          className="min-h-11 max-w-40 text-right"
          value={total.text}
          aria-invalid={Boolean(total.error)}
          aria-describedby={total.error ? 'credit-total-discount-error' : undefined}
          onChange={(event) => total.type(event.target.value)}
        />
        <ToggleGroup
          type="single"
          variant="outline"
          value={total.unit}
          aria-label={t('creditNotes.createDialog.discountUnit')}
          onValueChange={(value: string) => {
            if (value) total.changeUnit(value as DiscountUnit)
          }}
        >
          {UNIT_LABELS.map(([unit, key]) => (
            <ToggleGroupItem key={unit} value={unit} className="min-h-11 min-w-11">
              {t(key)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {total.error ? (
        <p id="credit-total-discount-error" role="alert" className="text-xs text-destructive">
          {total.error}
        </p>
      ) : null}
      {total.cleared ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('creditNotes.createDialog.discountCleared')}
        </p>
      ) : null}
      {total.inexactGross !== null ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('creditNotes.createDialog.discountInexact', { amount: formatCurrency(total.inexactGross) })}
        </p>
      ) : null}
    </div>
  )
}
