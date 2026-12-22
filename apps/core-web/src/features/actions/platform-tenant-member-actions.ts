import { MailPlus, UserCheck } from 'lucide-react'
import type { TFunction } from 'i18next'

import { formatTenantMemberRole } from '@/lib/i18n/enum-labels'
import type { ExistingTenantMember } from '@/pages/platform/existing-tenant-member'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

type RunContext = { resend: () => void; reactivate: () => void }

/**
 * Platform support actions on a member an invite ran into (AUT-3222). The pages behind them are
 * SUPER_ADMIN only (route guard and API guard), so there is no tenant permission to check here.
 */
export function createPlatformTenantMemberActions(
  t: TFunction<'platform'>,
): Record<'resend' | 'reactivate', EntityActionDefinition<ExistingTenantMember, RunContext>> {
  return {
    resend: {
      id: ids.platformTenantMemberResendInvite,
      label: t('tenants.existingMember.resend'),
      icon: MailPlus,
      isAllowed: () => true,
      isEnabled: (member) => member.isActive,
      run: (_member, context) => context.resend(),
    },
    reactivate: {
      id: ids.platformTenantMemberReactivate,
      label: t('tenants.existingMember.reactivate'),
      icon: UserCheck,
      isAllowed: () => true,
      isEnabled: (member) => !member.isActive,
      confirm: (member) => ({
        title: t('tenants.existingMember.confirmTitle'),
        description: t('tenants.existingMember.confirmDescription', {
          email: member.email,
          role: formatTenantMemberRole(member.role),
        }),
        confirmLabel: t('tenants.existingMember.reactivate'),
      }),
      run: (_member, context) => context.reactivate(),
    },
  }
}
