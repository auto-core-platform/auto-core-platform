import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { LineFormValues } from './vehicle-sale-line-form'

/** AUT-4550: the VAT rule of a fee, with receipt number and confirmation for money paid for the buyer. */
export function VehicleSaleLineTaxFields({
  values,
  onChange,
}: {
  values: LineFormValues
  onChange: (next: Partial<LineFormValues>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <div className="grid gap-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="sale-line-tax-rule">{t('sale.lines.taxRule')}</Label>
          <InfoHint label={t('sale.lines.passThroughInfoAria')}>{t('sale.lines.passThroughInfo')}</InfoHint>
        </div>
        <Select
          value={values.taxRule}
          onValueChange={(taxRule) => onChange({ taxRule: taxRule as LineFormValues['taxRule'] })}
        >
          <SelectTrigger id="sale-line-tax-rule" className="max-sm:min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="STANDARD">{t('sale.lines.vatRule')}</SelectItem>
            <SelectItem value="PASS_THROUGH">{t('sale.lines.passThrough')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {values.taxRule === 'PASS_THROUGH' ? (
        <>
          <div className="grid gap-2">
            <Label htmlFor="sale-line-receipt" className={REQUIRED_LABEL_CLASS}>
              {t('sale.lines.receiptNumber')}
            </Label>
            <Input
              id="sale-line-receipt"
              className="max-sm:min-h-11"
              maxLength={60}
              aria-required
              value={values.passThroughReference}
              onChange={(event) => onChange({ passThroughReference: event.target.value })}
            />
          </div>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="sale-line-confirmed"
              aria-required
              checked={values.passThroughConfirmed}
              onCheckedChange={(checked) => onChange({ passThroughConfirmed: checked === true })}
            />
            <Label htmlFor="sale-line-confirmed" className={`${REQUIRED_LABEL_CLASS} py-2 leading-snug`}>
              {t('sale.lines.passThroughConfirm')}
            </Label>
          </div>
        </>
      ) : null}
    </>
  )
}
