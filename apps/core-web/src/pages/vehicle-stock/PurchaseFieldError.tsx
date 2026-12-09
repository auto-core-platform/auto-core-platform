import { useTranslation } from 'react-i18next'
import { maxPurchaseYear, type PurchaseIdentityErrors } from './purchase-validation'

/** Inline error for one purchase identity field; the input points at it with aria-describedby. */
export function PurchaseFieldError({
  field,
  errors,
}: {
  field: keyof PurchaseIdentityErrors
  errors: PurchaseIdentityErrors
}) {
  const { t } = useTranslation('vehicleStock')
  const key = errors[field]
  if (!key) return null
  return (
    <span id={`purchase-${field}-invalid`} role="alert" className="block text-sm text-destructive">
      {t(`purchase.${key}`, { max: maxPurchaseYear() })}
    </span>
  )
}
