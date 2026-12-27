import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Badge } from '@/components/ui/badge'

/** Marks a tenant in which nobody can grant the owner role (AUT-3230). */
export function OwnerMissingBadge({ tenant }: { tenant: PlatformTenant }) {
  const { t } = useTranslation('platform')
  if (tenant.hasOwner) return null
  return (
    <Badge variant='destructive' data-testid='platform-tenant-owner-missing'>
      {t('tenants.ownerMissing')}
    </Badge>
  )
}
