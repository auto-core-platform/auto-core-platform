import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useTenantApiKeys } from '@/api/api-keys'
import type { TenantMember } from '@/api/tenant-members'
import { Button } from '@/components/ui/button'

function ApiKeysLink({ label }: { label: string }) {
  return (
    <Button asChild variant='outline' className='min-h-11'>
      <Link to='/settings/api-keys'>{label}</Link>
    </Button>
  )
}

function ActiveKeysOfMember({ userId }: { userId: string }) {
  const { t } = useTranslation('settings')
  const { data, error } = useTenantApiKeys()
  const count = data?.data.filter((key) => key.status === 'ACTIVE' && key.createdByUserId === userId).length ?? 0
  if (!error && count === 0) return null

  return (
    <div role='status' className='space-y-2 rounded-md border border-border bg-muted/40 p-3' data-testid='team-member-api-keys'>
      <p className='text-sm'>{error ? t('team.sheet.apiKeys.loadFailed') : t('team.sheet.apiKeys.active', { count })}</p>
      <ApiKeysLink label={t('team.sheet.apiKeys.review')} />
    </div>
  )
}

function ReadableKeysOfMember({ userId }: { userId: string }) {
  const access = useAccess()
  return can(access, 'api_key.read') ? <ActiveKeysOfMember userId={userId} /> : null
}

/** AUT-3522: keys of a locked person keep working (ADR-0026), so the sheet says which are still active. */
export function MemberApiKeysNotice({ member }: { member: TenantMember }) {
  return member.isActive ? null : <ReadableKeysOfMember userId={member.userId} />
}
