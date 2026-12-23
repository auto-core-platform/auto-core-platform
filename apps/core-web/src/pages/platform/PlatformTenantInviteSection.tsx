import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type PlatformTenant, type PlatformTenantInvite, useInvitePlatformTenantAdmin } from '@/api/platform-tenants'
import { announceInvite } from '@/components/platform/platform-invite-text'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

type InviteRole = 'OWNER' | 'ADMIN'

type Props = {
  tenant: PlatformTenant
  onInviteResult: (invite: PlatformTenantInvite | null) => void
}

export function PlatformTenantInviteSection({ tenant, onInviteResult }: Props) {
  const { t } = useTranslation('platform')
  const inviteMutation = useInvitePlatformTenantAdmin()
  const [email, setEmail] = React.useState('')
  const [role, setRole] = React.useState<InviteRole>('ADMIN')

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault()
    onInviteResult(null)
    try {
      const invite = await inviteMutation.mutateAsync({ id: tenant.id, data: { email: email.trim(), role } })
      announceInvite(invite, t)
      onInviteResult(invite)
      setEmail('')
    } catch (inviteError: unknown) {
      toast.error(getErrorMessage(inviteError, t('tenants.toast.inviteFailed')))
    }
  }

  return (
    <form
      onSubmit={handleInvite}
      className='mt-6 space-y-4 border-t border-border pt-6'
      data-testid='platform-tenant-invite'
    >
      <h3 className='text-sm font-semibold'>{t('tenants.invite.title')}</h3>
      {tenant.memberCount === 0 ? (
        <p className='text-sm text-muted-foreground' data-testid='platform-tenant-invite-empty'>
          {t('tenants.invite.emptyHint')}
        </p>
      ) : null}
      <div className='space-y-2'>
        <Label htmlFor='tenant-invite-email'>{t('tenants.invite.email')}</Label>
        <Input
          id='tenant-invite-email'
          type='email'
          className='max-sm:min-h-11'
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='tenant-invite-role'>{t('tenants.invite.role')}</Label>
        <Select value={role} onValueChange={(next) => setRole(next as InviteRole)}>
          <SelectTrigger id='tenant-invite-role' className='max-sm:min-h-11'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='ADMIN'>{t('tenants.invite.roleAdmin')}</SelectItem>
            <SelectItem value='OWNER'>{t('tenants.invite.roleOwner')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Button type='submit' className='max-sm:min-h-11' disabled={inviteMutation.isPending || !tenant.isActive}>
        {t('tenants.invite.submit')}
      </Button>
    </form>
  )
}
