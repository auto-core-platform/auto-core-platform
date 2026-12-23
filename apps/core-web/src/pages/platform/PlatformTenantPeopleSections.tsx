import type { PlatformTenant, PlatformTenantInvite } from '@/api/platform-tenants'
import { PlatformInviteResult } from '@/components/platform/PlatformInviteResult'

import { PlatformTenantInviteSection } from './PlatformTenantInviteSection'
import { PlatformTenantMembersSection } from './PlatformTenantMembersSection'

type Props = {
  tenant: PlatformTenant
  /** Outcome of the last invite or resend; may belong to a tenant viewed before. */
  inviteResult: PlatformTenantInvite | null
  onInviteResult: (invite: PlatformTenantInvite | null) => void
}

/** Members list plus invite form; the list remounts when the member count changes (e.g. after an invite). */
export function PlatformTenantPeopleSections({ tenant, inviteResult, onInviteResult }: Props) {
  return (
    <>
      <PlatformTenantMembersSection
        key={`${tenant.id}-${tenant.memberCount}`}
        tenant={tenant}
        onInviteResult={onInviteResult}
      />
      {inviteResult?.tenantId === tenant.id ? <PlatformInviteResult invite={inviteResult} /> : null}
      <PlatformTenantInviteSection tenant={tenant} onInviteResult={onInviteResult} />
    </>
  )
}
