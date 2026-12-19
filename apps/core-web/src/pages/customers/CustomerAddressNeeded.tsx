import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { CustomerIdentityField } from '@/components/customers/customer-identity'

/** One short line at an empty address field: an order needs it, the customer does not (AUT-2711). */
export function NeededForOrdersHint({ field, missing }: { field: CustomerIdentityField; missing: CustomerIdentityField[] }) {
  const { t } = useTranslation('customers')
  if (!missing.includes(field)) return null
  return (
    <p className='text-xs text-muted-foreground' data-testid={`${field}-needed-for-orders`}>
      {t('detail.neededForOrders')}
    </p>
  )
}

/** Card mark while Straße, PLZ or Ort is empty. */
export function AddressIncompleteBadge({ missing }: { missing: CustomerIdentityField[] }) {
  const { t } = useTranslation('customers')
  if (missing.length === 0) return null
  return (
    <Badge variant='outline' data-testid='customer-address-incomplete'>
      {t('detail.addressIncomplete')}
    </Badge>
  )
}
