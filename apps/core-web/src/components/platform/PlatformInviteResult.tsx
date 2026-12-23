import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { PlatformTenantInvite } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import { inviteHeadline } from './platform-invite-text'

function CopyableLink({ link }: { link: string }) {
  const { t } = useTranslation('platform')
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success(t('tenants.inviteResult.copied'))
    } catch {
      toast.error(t('tenants.inviteResult.copyFailed'))
    }
  }
  return (
    <div className='flex flex-col gap-2 sm:flex-row'>
      <Input readOnly value={link} className='min-h-11' aria-label={t('tenants.inviteResult.link')} />
      <Button type='button' variant='outline' className='min-h-11 shrink-0' onClick={() => void copyLink()}>
        {t('tenants.inviteResult.copyLink')}
      </Button>
    </div>
  )
}

/** Second line: whether an existing account was told, or how to hand over the link instead. */
function InviteFollowUp({ invite }: { invite: PlatformTenantInvite }) {
  const { t } = useTranslation('platform')
  if (invite.invitationStatus === 'ACCEPTED') {
    return (
      <p>{invite.emailSent ? t('tenants.inviteResult.noticeSent') : t('tenants.inviteResult.noticeNotSent')}</p>
    )
  }
  if (invite.emailSent) return null
  return invite.inviteLink ? <CopyableLink link={invite.inviteLink} /> : <p>{t('tenants.inviteResult.noLink')}</p>
}

const scrollIntoSheetView = (node: HTMLElement | null) => node?.scrollIntoView?.({ block: 'nearest' })

/** Stays in the tenant sheet until it closes; the link lives only in memory. */
export function PlatformInviteResult({ invite }: { invite: PlatformTenantInvite }) {
  const { t } = useTranslation('platform')
  return (
    <div
      ref={scrollIntoSheetView}
      role='status'
      className={`mt-6 space-y-2 break-words rounded-md border p-3 text-sm ${
        invite.emailSent ? 'border-border' : 'border-warning'
      }`}
      data-testid='platform-tenant-invite-result'
    >
      <p className='font-medium'>{inviteHeadline(invite, t)}</p>
      <InviteFollowUp invite={invite} />
    </div>
  )
}
