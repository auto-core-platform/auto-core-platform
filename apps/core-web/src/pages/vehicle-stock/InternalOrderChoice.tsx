import { useTranslation } from 'react-i18next'

import type { InternalOrderResolution } from '@/api/vehicle-stock'
import { ChoiceField } from './deposit-fields'

/** Asked whenever positions leave a sale while its internal order is open (AUT-4551). */
export function InternalOrderChoice({
  orderNumber,
  value,
  onChange,
}: {
  orderNumber: string
  value: InternalOrderResolution | null
  onChange: (value: InternalOrderResolution) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <ChoiceField
      name="sale-internal-order-resolution"
      legend={t('sale.lines.internalOrder.question', { number: orderNumber })}
      options={[
        { value: 'remove', label: t('sale.lines.internalOrder.remove') },
        { value: 'keep', label: t('sale.lines.internalOrder.keep') },
      ]}
      value={value}
      onChange={onChange}
    />
  )
}
