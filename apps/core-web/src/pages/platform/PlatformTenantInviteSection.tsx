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

import { type ExistingTenantMember, toExistingTenantMember } from './existing-tenant-member'
import { PlatformTenantExistingMember } from './PlatformTenantExistingMember'

type InviteRole = 'OWNER' | 'ADMIN'

/** A tenant without an owner cannot appoint one itself, so the platform invite starts with OWNER. */
function defaultInviteRole(tenant: PlatformTenant): InviteRole {
  return tenant.hasOwner ? 'ADMIN' : 'OWNER'
}

type Props = {
  tenant: PlatformTenant
  onInviteResult: (invite: PlatformTenantInvite | null) => void
}

export function PlatformTenantInviteSection({ tenant, onInviteResult }: Props) {
  const { t } = useTranslation('platform')
  const inviteMutation = useInvitePlatformTenantAdmin()
  const [email, setEmail] = React.useState('')
  const [chosenRole, setChosenRole] = React.useState<InviteRole | null>(null)
  const role = chosenRole ?? defaultInviteRole(tenant)
  const [existing, setExisting] = React.useState<ExistingTenantMember | null>(null)

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault()
    setExisting(null)
    onInviteResult(null)
    try {
      const invite = await inviteMutation.mutateAsync({ id: tenant.id, data: { email: email.trim(), role } })
      announceInvite(invite, t)
      onInviteResult(invite)
      setEmail('')
    } catch (inviteError: unknown) {
      const member = toExistingTenantMember(inviteError, email.trim())
      if (member) {
        setExisting(member)
        return
      }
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
          onChange={(event) => {
            setEmail(event.target.value)
            setExisting(null)
          }}
          required
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='tenant-invite-role'>{t('tenants.invite.role')}</Label>
        <Select value={role} onValueChange={(next) => setChosenRole(next as InviteRole)}>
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
      {existing ? (
        <PlatformTenantExistingMember
          tenantId={tenant.id}
          member={existing}
          onInviteResult={onInviteResult}
          onReactivated={() => setExisting({ ...existing, isActive: true })}
        />
      ) : null}
    </form>
  )
}
