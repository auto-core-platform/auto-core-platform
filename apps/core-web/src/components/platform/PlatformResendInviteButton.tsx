import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type PlatformTenantInvite, useResendPlatformTenantInvite } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'

import { announceInvite } from './platform-invite-text'

type Props = {
  tenantId: string
  memberId: string
  onResult: (invite: PlatformTenantInvite | null) => void
  /** Longer text where the button stands without a member row. */
  label?: string
}

export function PlatformResendInviteButton({ tenantId, memberId, onResult, label }: Props) {
  const { t } = useTranslation('platform')
  const resendMutation = useResendPlatformTenantInvite()

  const resend = async () => {
    onResult(null)
    try {
      const invite = await resendMutation.mutateAsync({ id: tenantId, memberId })
      announceInvite(invite, t)
      onResult(invite)
    } catch (resendError: unknown) {
      toast.error(getErrorMessage(resendError, t('tenants.toast.resendFailed')))
    }
  }

  return (
    <Button
      type='button'
      variant='outline'
      className='min-h-11'
      onClick={() => void resend()}
      disabled={resendMutation.isPending}
    >
      {label ?? t('tenants.members.resend')}
    </Button>
  )
}
