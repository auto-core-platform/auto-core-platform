import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { TenantMemberInvite } from '@/api/tenant-members'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'

/** Dialog body after an invitation: names the address and offers the link to copy. */
export function TeamInviteSuccess({ invite, onClose }: { invite: TenantMemberInvite; onClose: () => void }) {
  const { t } = useTranslation('settings')

  const copyLink = async () => {
    if (!invite.inviteLink) return
    try {
      await navigator.clipboard.writeText(invite.inviteLink)
      toast.success(t('team.inviteSuccess.copied'))
    } catch {
      toast.error(t('team.inviteSuccess.copyFailed'))
    }
  }

  return (
    <div className='space-y-4' data-testid='team-invite-success'>
      <p className='text-sm' role='status'>
        {invite.emailSent
          ? t('team.inviteSuccess.sent', { email: invite.email })
          : t('team.inviteSuccess.notSent', { email: invite.email })}
      </p>
      <DialogFooter className='gap-2'>
        {invite.inviteLink ? (
          <Button type='button' variant='outline' className='min-h-11' onClick={() => void copyLink()}>
            {t('team.inviteSuccess.copyLink')}
          </Button>
        ) : null}
        <Button type='button' className='min-h-11' onClick={onClose}>
          {t('team.inviteSuccess.close')}
        </Button>
      </DialogFooter>
    </div>
  )
}
