import { useTranslation } from 'react-i18next'

import type { DiscountType } from '@/api/types'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { discountError, type DraftDiscount } from '@/lib/invoice-discount'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { formatCurrency } from '@/lib/utils'

interface InvoiceDiscountFieldProps {
  id: string
  type: DiscountType | null | undefined
  value: DraftDiscount['value'] | undefined
  /** The amount the discount is taken from; a fixed amount above it is refused. */
  base: number
  typeLabel: string
  valueLabel: string
  onChange: (discount: DraftDiscount) => void
}

/** A discount in percent or euros, refused at the field when it is more than 100 % or than the amount. */
export function InvoiceDiscountField({ id, type, value, base, typeLabel, valueLabel, onChange }: InvoiceDiscountFieldProps) {
  const { t } = useTranslation('sales')
  const selected = type ?? 'PERCENTAGE'
  const error = discountError(type, value, base)
  return (
    <div className="flex items-start gap-1">
      {/* The shared select class is full width, so the box around it sets the size. */}
      <div className="w-16 shrink-0">
        <select
          aria-label={typeLabel}
          className={`${mobileNativeSelectClass} min-h-11`}
          value={selected}
          onChange={(event) => onChange({ type: event.target.value as DiscountType, value: value ?? '' })}
        >
          <option value="PERCENTAGE">%</option>
          <option value="FLAT_AMOUNT">€</option>
        </select>
      </div>
      <div className="min-w-0 flex-1">
        <LineDecimalInput
          id={id}
          className="min-h-11"
          kind="price"
          optional
          aria-label={valueLabel}
          value={value}
          onValueChange={(next) => onChange({ type: selected, value: next })}
          error={error && error !== 'unreadable' ? t(`invoiceEditor.discountErrors.${error}`, { max: formatCurrency(Math.max(0, base)) }) : null}
        />
      </div>
    </div>
  )
}
