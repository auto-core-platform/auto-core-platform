import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { createVendorDetailActions } from '@/features/actions/purchasing-vendor-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { Badge } from '@/components/ui/badge'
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
  vendorId,
  isInactive,
  disabled,
  onChange,
}: {
  vendorId: string
  isInactive: boolean
  disabled: boolean
  onChange: (isActive: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { toggleActive } = useMemo(() => createVendorDetailActions(t, !isInactive), [t, isInactive])
  return (
    <RegistryActionButton
      action={toggleActive}
      record={{ id: vendorId, is_active: !isInactive }}
      runContext={{ onSetActive: (_id, isActive) => onChange(isActive) }}
      access={access}
      label={t(isInactive ? 'vendors.detail.activate' : 'vendors.detail.deactivate')}
      showIcon={false}
      variant='outline'
      className='max-sm:min-h-11'
      disabled={disabled}
    />
  )
}
