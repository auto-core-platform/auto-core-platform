import { useTranslation } from 'react-i18next'

import { type PlatformTenantMember, usePlatformTenantMembers } from '@/api/platform-tenants'
import { Badge } from '@/components/ui/badge'
import { formatTenantMemberRole } from '@/lib/i18n/enum-labels'

function MemberRow({ member }: { member: PlatformTenantMember }) {
  const { t } = useTranslation('platform')
  return (
    <li
      className='flex min-h-11 flex-wrap items-center justify-between gap-2 py-2'
      data-testid='platform-tenant-member'
    >
      <div className='min-w-0'>
        <p className='truncate text-sm font-medium'>{member.email}</p>
        {member.displayName ? <p className='truncate text-xs text-muted-foreground'>{member.displayName}</p> : null}
      </div>
      <div className='flex items-center gap-2'>
        <Badge variant='secondary'>{formatTenantMemberRole(member.role)}</Badge>
        <Badge variant={member.isActive ? 'outline' : 'destructive'}>
          {member.isActive ? t('tenants.members.active') : t('tenants.members.inactive')}
        </Badge>
      </div>
    </li>
  )
}

export function PlatformTenantMembersSection({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation('platform')
  const { data, isLoading, isError } = usePlatformTenantMembers(tenantId)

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
            <MemberRow key={member.id} member={member} />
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
