import { useTranslation } from 'react-i18next'

import { isLegacyOwner } from '@/access/legacy-roles'
import { usePurchaseContractText } from '@/api/vehicle-purchase-contract'
import { useOptionalAuth } from '@/auth/AuthProvider'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Tells the owner that no lawyer has confirmed the wording of the purchase contract yet (AUT-4509). */
export function PurchaseContractTextNotice() {
  const { t } = useTranslation('settings')
  const isOwner = isLegacyOwner(useOptionalAuth()?.claims?.role)
  const { data } = usePurchaseContractText(isOwner)
  if (!isOwner || !data || data.lawyer_confirmed) return null
  return (
    <Alert role="note">
      <AlertTitle as="h3">{t('purchaseContractText.title')}</AlertTitle>
      <AlertDescription>{t('purchaseContractText.body', { version: data.version })}</AlertDescription>
    </Alert>
  )
}
