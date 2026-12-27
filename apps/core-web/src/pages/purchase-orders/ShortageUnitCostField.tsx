import { useTranslation } from 'react-i18next'
import type { PartsShortage } from '@/api/types'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseUnitCost } from './shortage-groups'
import { hasTooManyPriceDecimals } from '@/lib/unit-price'

/** Unit cost of one shortage line; a line selected for ordering shows at the field why its value blocks the order (AUT-2785). */
export function ShortageUnitCostField({
  shortage,
  required,
  value,
  onChange,
}: {
  shortage: PartsShortage
  required: boolean
  value: string
  onChange: (value: string) => void
}) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useTranslation('finance')
  const id = `cost-${shortage.workshopTaskLineItemId}`
  const missing = required && parseUnitCost(value) === null ? t('shortages.unitCostError') : null
  const error = hasTooManyPriceDecimals(value) ? tCommon('inputErrors.unitPriceDecimals') : missing
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex items-center gap-2">
        <Label htmlFor={id} className={required ? `text-sm ${REQUIRED_LABEL_CLASS}` : 'text-sm'}>
          {t('columns.unitCost')}
        </Label>
        <Input
          id={id}
          inputMode="decimal"
          className="w-24 text-right max-sm:min-h-11 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
          aria-label={t('shortages.unitCostLabel', { item: shortage.itemNo })}
          aria-required={required}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          {...fieldInvalidProps(`${id}-error`, error)}
        />
      </div>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}
