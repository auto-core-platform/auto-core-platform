import { useTranslation } from 'react-i18next'
import { NumberField } from '@/components/vehicle-stock/NumberField'

/** `hidden`: the API omits the price of a booked purchase without vehicle_stock.cost.read (AUT-3578). */
export function PurchasePriceField({
  value,
  hidden,
  disabled,
  error,
  onChange,
}: {
  value: string
  hidden: boolean
  disabled: boolean
  error: string | null
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  if (hidden) return null
  return (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{t('purchase.purchasePrice')} *</span>
      <NumberField
        kind="amount"
        disabled={disabled}
        aria-required="true"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'purchase-price-invalid' : undefined}
        onValueChange={onChange}
      />
      {error && (
        <span id="purchase-price-invalid" role="alert" className="block text-sm text-destructive">
          {error}
        </span>
      )}
    </label>
  )
}
