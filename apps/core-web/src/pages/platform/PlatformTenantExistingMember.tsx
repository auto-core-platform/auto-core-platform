import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { type PlatformTenantInvite, useReactivatePlatformTenantMember } from '@/api/platform-tenants'
import { PlatformResendInviteButton } from '@/components/platform/PlatformResendInviteButton'
import { createPlatformTenantMemberActions } from '@/features/actions/platform-tenant-member-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatTenantMemberRole } from '@/lib/i18n/enum-labels'

import type { ExistingTenantMember } from './existing-tenant-member'

/** Shown after an invite hit an existing member: resend, or reactivate after confirmation (AUT-3222). */
export function PlatformTenantExistingMember({
  tenantId,
  member,
  onReactivated,
  onInviteResult,
}: {
  tenantId: string
  member: ExistingTenantMember
  onReactivated: () => void
  onInviteResult: (invite: PlatformTenantInvite | null) => void
}) {
  const { t } = useTranslation('platform')
  const reactivate = useReactivatePlatformTenantMember()
  const access = useAccess()
  const { reactivate: reactivateAction } = createPlatformTenantMemberActions(t)
  const role = formatTenantMemberRole(member.role)

  const handleReactivate = async () => {
    try {
      await reactivate.mutateAsync({ id: tenantId, memberId: member.memberId })
      toast.success(t('tenants.existingMember.reactivated'))
      onReactivated()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tenants.existingMember.reactivateFailed')))
    }
  }

  return (
    <div className='space-y-2 rounded-md border border-border p-3' data-testid='platform-tenant-existing-member'>
      <p className='break-words text-sm' role='status'>
        {member.isActive
          ? t('tenants.existingMember.active', { role })
          : t('tenants.existingMember.inactive', { role })}
      </p>
      {member.isActive ? (
        <PlatformResendInviteButton
          tenantId={tenantId}
          memberId={member.memberId}
          onResult={onInviteResult}
          label={t('tenants.existingMember.resend')}
        />
      ) : null}
      <RegistryActionButton
        action={reactivateAction}
        record={member}
        runContext={{ reactivate: handleReactivate }}
        access={access}
        className='min-h-11'
        loading={reactivate.isPending}
      />
    </div>
  )
}
