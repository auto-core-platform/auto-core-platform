import type { PlatformTenant } from '@/api/platform-tenants'

import { PlatformTenantInviteSection } from './PlatformTenantInviteSection'
import { PlatformTenantMembersSection } from './PlatformTenantMembersSection'

/** Members list plus invite form; the list remounts when the member count changes (e.g. after an invite). */
export function PlatformTenantPeopleSections({ tenant }: { tenant: PlatformTenant }) {
  return (
    <>
      <PlatformTenantMembersSection key={`${tenant.id}-${tenant.memberCount}`} tenantId={tenant.id} />
      <PlatformTenantInviteSection tenant={tenant} />
    </>
  )
}
