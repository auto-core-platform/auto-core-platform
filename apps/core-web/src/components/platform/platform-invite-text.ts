import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import type { PlatformTenantInvite } from '@/api/platform-tenants'

/** One sentence naming what happened to the invitation (AUT-3223). */
export function inviteHeadline(invite: PlatformTenantInvite, t: TFunction<'platform'>) {
  const values = { email: invite.email }
  if (invite.invitationStatus === 'ACCEPTED') return t('tenants.inviteResult.existing', values)
  return invite.emailSent ? t('tenants.inviteResult.sent', values) : t('tenants.inviteResult.notSent', values)
}

/** A success toast only when a mail really went out. */
export function announceInvite(invite: PlatformTenantInvite, t: TFunction<'platform'>) {
  const show = invite.emailSent ? toast.success : toast.warning
  show(inviteHeadline(invite, t))
}
