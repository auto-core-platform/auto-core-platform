import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useReactivatePlatformTenantMember,
  useResendPlatformTenantMemberInvite,
} from '@/api/platform-tenants'
import { useAccess } from '@/access/use-access'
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
}: {
  tenantId: string
  member: ExistingTenantMember
  onReactivated: () => void
}) {
  const { t } = useTranslation('platform')
  const resend = useResendPlatformTenantMemberInvite()
  const reactivate = useReactivatePlatformTenantMember()
  const access = useAccess()
  const actions = createPlatformTenantMemberActions(t)
  const role = formatTenantMemberRole(member.role)
  const target = { tenantId, memberId: member.memberId }

  const handleResend = async () => {
    try {
      const invite = await resend.mutateAsync(target)
      toast.success(invite.emailSent ? t('tenants.existingMember.resent') : t('tenants.existingMember.resentNoEmail'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tenants.existingMember.resendFailed')))
    }
  }

  const handleReactivate = async () => {
    try {
      await reactivate.mutateAsync(target)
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
      {[actions.resend, actions.reactivate].map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={member}
          runContext={{ resend: handleResend, reactivate: handleReactivate }}
          access={access}
          className='min-h-11'
          loading={resend.isPending || reactivate.isPending}
        />
      ))}
    </div>
  )
}
