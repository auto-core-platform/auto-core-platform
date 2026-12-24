import { useTranslation } from 'react-i18next'

import {
  type PlatformTenant,
  type PlatformTenantInvite,
  type PlatformTenantMember,
  usePlatformTenantMembers,
} from '@/api/platform-tenants'
import { PlatformResendInviteButton } from '@/components/platform/PlatformResendInviteButton'
import { Badge } from '@/components/ui/badge'
import { formatTenantMemberRole } from '@/lib/i18n/enum-labels'

type MemberRowProps = {
  member: PlatformTenantMember
  tenant: PlatformTenant
  onInviteResult: (invite: PlatformTenantInvite | null) => void
}

function MemberRow({ member, tenant, onInviteResult }: MemberRowProps) {
  const { t } = useTranslation('platform')
  const invitePending = member.isActive && member.invitationStatus === 'INVITED'
  return (
    <li
      className='flex min-h-11 flex-wrap items-center justify-between gap-2 py-2'
      data-testid='platform-tenant-member'
    >
      <div className='min-w-0'>
        <p className='truncate text-sm font-medium'>{member.email}</p>
        {member.displayName ? <p className='truncate text-xs text-muted-foreground'>{member.displayName}</p> : null}
      </div>
      <div className='flex flex-wrap items-center gap-2'>
        {invitePending ? <Badge variant='outline'>{t('tenants.members.invited')}</Badge> : null}
        <Badge variant='secondary'>{formatTenantMemberRole(member.role)}</Badge>
        <Badge variant={member.isActive ? 'outline' : 'destructive'}>
          {member.isActive ? t('tenants.members.active') : t('tenants.members.inactive')}
        </Badge>
        {invitePending && tenant.isActive ? (
          <PlatformResendInviteButton tenantId={tenant.id} memberId={member.id} onResult={onInviteResult} />
        ) : null}
      </div>
    </li>
  )
}

export function PlatformTenantMembersSection({
  tenant,
  onInviteResult,
}: Omit<MemberRowProps, 'member'>) {
  const { t } = useTranslation('platform')
  const { data, isLoading, isError } = usePlatformTenantMembers(tenant.id)

  return (
    <section className='mt-6 space-y-2 border-t border-border pt-6' data-testid='platform-tenant-members'>
      <h3 className='text-sm font-semibold'>{t('tenants.members.title')}</h3>
      {isError ? (
        <p className='text-sm text-destructive' role='alert'>
          {t('tenants.members.loadFailed')}
        </p>
      ) : isLoading ? (
        <p className='text-sm text-muted-foreground' aria-busy='true'>…</p>
      ) : data && data.length > 0 ? (
        <ul className='divide-y divide-border'>
          {data.map((member) => (
            <MemberRow key={member.id} member={member} tenant={tenant} onInviteResult={onInviteResult} />
          ))}
        </ul>
      ) : (
        <p className='text-sm text-muted-foreground' data-testid='platform-tenant-members-empty'>
          {t('tenants.members.empty')}
        </p>
      )}
    </section>
  )
}
