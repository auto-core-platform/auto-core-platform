import { useTranslation } from 'react-i18next'

import type { DiscountType } from '@/api/types'
import { LINE_FIELD, LINE_NUMBER } from '@/components/document/document-line-layout'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { discountError, type DraftDiscount } from '@/lib/invoice-discount'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn, formatCurrency } from '@/lib/utils'

interface InvoiceDiscountFieldProps {
  id: string
  type: DiscountType | null | undefined
  value: DraftDiscount['value'] | undefined
  /** The amount the discount is taken from; a fixed amount above it is refused. */
  base: number
  typeLabel: string
  valueLabel: string
  onChange: (discount: DraftDiscount) => void
  /** In a row of the lines table, with its height and quiet look. */
  inLine?: boolean
}

const FIELD = 'h-9 max-sm:min-h-11 pointer-coarse:min-h-11'

const LOOK = {
  own: { box: 'flex items-start gap-1', value: cn(FIELD, 'tabular-nums sm:text-right'), type: cn(FIELD, 'w-16 shrink-0 py-0') },
  line: {
    box: 'flex gap-1 line-table:w-40 line-quiet:w-24 line-row:w-auto line-row:line-quiet:w-auto line-row:gap-0.5',
    value: cn(LINE_FIELD, LINE_NUMBER, 'min-w-0'),
    type: cn(LINE_FIELD, 'w-20 shrink-0 line-table:w-14 line-quiet:w-7 line-quiet:appearance-none line-quiet:px-0 line-quiet:text-center'),
  },
}

/** Without a discount a quiet line reads "–"; the kind appears with the pointer or the focus. */
const HIDDEN_TYPE = 'line-quiet:opacity-0 line-quiet:group-hover/discount:opacity-100 line-quiet:group-focus-within/discount:opacity-100'

/** A discount in percent or euros, refused at the field when it is more than 100 % or than the amount. */
export function InvoiceDiscountField({ id, type, value, base, typeLabel, valueLabel, onChange, inLine = false }: InvoiceDiscountFieldProps) {
  const { t } = useTranslation('sales')
  const selected = type ?? 'PERCENTAGE'
  const error = discountError(type, value, base)
  const look = LOOK[inLine ? 'line' : 'own']
  const isEmpty = value === '' || value == null
  return (
    <div className={look.box}>
      <div className="w-full min-w-0">
        <LineDecimalInput
          id={id}
          className={look.value}
          kind="price"
          optional
          placeholder="–"
          aria-label={valueLabel}
          value={value}
          onValueChange={(next) => onChange({ type: selected, value: next })}
          error={error && error !== 'unreadable' ? t(`invoiceEditor.discountErrors.${error}`, { max: formatCurrency(Math.max(0, base)) }) : null}
        />
      </div>
      <select
        aria-label={typeLabel}
        className={cn(mobileNativeSelectClass, look.type, inLine && isEmpty && HIDDEN_TYPE)}
        value={selected}
        onChange={(event) => onChange({ type: event.target.value as DiscountType, value: value ?? '' })}
      >
        <option value="PERCENTAGE">%</option>
        <option value="FLAT_AMOUNT">€</option>
      </select>
    </div>
  )
}
