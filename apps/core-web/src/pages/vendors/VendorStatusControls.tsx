import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { canManageVendors } from '@/features/actions/action-role-predicates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'

/** "Inactive" badge with its hint next to the vendor id (AUT-1835). Renders nothing for an active vendor. */
export function VendorInactiveBadge({ isInactive }: { isInactive: boolean }) {
  const { t } = useTranslation('finance')
  if (!isInactive) return null
  return (
    <>
      <Badge variant='outline' data-testid='vendor-inactive-badge'>
        {t('vendors.detail.inactiveBadge')}
      </Badge>
      <InfoHint label={t('vendors.detail.inactiveHintLabel')}>{t('vendors.detail.inactiveHint')}</InfoHint>
    </>
  )
}

/** Deactivate or reactivate the vendor; inactive vendors leave the pickers for new documents (AUT-1835). */
export function VendorStatusToggle({
  isInactive,
  disabled,
  onChange,
}: {
  isInactive: boolean
  disabled: boolean
  onChange: (isActive: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  if (!canManageVendors(access)) return null
  return (
    <Button
      variant='outline'
      className='max-sm:min-h-11'
      disabled={disabled}
      onClick={() => onChange(isInactive)}
      data-action-id='vendor.toggleActive'
    >
      {t(isInactive ? 'vendors.detail.activate' : 'vendors.detail.deactivate')}
    </Button>
  )
}
