import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { TenantMemberInvite } from '@/api/tenant-members'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'

/** Text for the outcome: mail sent, no mail but a link to copy, already a user, or nothing to hand over. */
function resultText(invite: TenantMemberInvite, t: TFunction<'settings'>) {
  const values = { email: invite.email }
  if (invite.emailSent) return t('team.inviteSuccess.sent', values)
  if (invite.inviteLink) return t('team.inviteSuccess.notSent', values)
  return invite.invitationStatus === 'ACCEPTED'
    ? t('team.inviteSuccess.added', values)
    : t('team.inviteSuccess.noLink', values)
}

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
        {resultText(invite, t)}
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
