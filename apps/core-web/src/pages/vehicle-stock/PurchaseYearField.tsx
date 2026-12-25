import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { PurchaseFieldError } from './PurchaseFieldError'
import type { PurchaseIdentityErrors } from './purchase-validation'

/** The year has no default: flag it once the user left the field or filled the other required fields. */
function isYearMissing(
  form: { year: string; vin: string; make: string; model: string; purchase_price: string },
  touched: boolean,
): boolean {
  if (form.year.trim()) return false
  return touched || Boolean(form.vin && form.make && form.model && form.purchase_price)
}

export function PurchaseYearField({
  form,
  disabled,
  error,
  onChange,
}: {
  form: { year: string; vin: string; make: string; model: string; purchase_price: string }
  disabled: boolean
  error: PurchaseIdentityErrors
  onChange: (year: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const [touched, setTouched] = useState(false)
  const missing = !disabled && isYearMissing(form, touched)
  return (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{t('purchase.year')} *</span>
      <Input
        disabled={disabled}
        type="number"
        required
        aria-invalid={missing || Boolean(error.year)}
        aria-describedby={
          error.year ? 'purchase-year-invalid' : missing ? 'purchase-year-error' : undefined
        }
        value={form.year}
        onBlur={() => setTouched(true)}
        onChange={(event) => onChange(event.target.value)}
      />
      {missing ? (
        <span id="purchase-year-error" role="alert" className="block text-sm text-destructive">
          {t('purchase.yearRequired')}
        </span>
      ) : null}
      <PurchaseFieldError field="year" errors={error} />
    </label>
  )
}
