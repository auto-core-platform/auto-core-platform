import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type TenantMember, useSetTenantMemberSites, useTenantMemberSites } from '@/api/tenant-members'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

import { SiteCheckboxList } from './site-checkbox-list'
import { useAssignableSites } from './use-assignable-sites'

/** Sites of one member in the details sheet: each checkbox change saves the whole selection. */
export function MemberSitesSection({ member, locked }: { member: TenantMember; locked: boolean }) {
  const { t } = useTranslation('settings')
  const directory = useAssignableSites()
  const memberSites = useTenantMemberSites(member.id)
  const setSites = useSetTenantMemberSites()

  const save = async (siteIds: string[]) => {
    try {
      await setSites.mutateAsync({ id: member.id, siteIds })
      toast.success(t('team.toast.sitesUpdated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.toast.sitesFailed')))
    }
  }

  const loadError = directory.error ?? memberSites.error
  return (
    <div className='space-y-2'>
      <Label>{t('team.sheet.sites')}</Label>
      {loadError ? (
        <p className='text-sm text-destructive' role='alert'>
          {getErrorMessage(loadError, t('team.sites.loadFailed'))}
        </p>
      ) : directory.isLoading || memberSites.isLoading ? (
        <p className='text-sm text-muted-foreground'>{t('team.sites.loading')}</p>
      ) : (
        <SiteCheckboxList
          idPrefix={`member-${member.id}`}
          sites={directory.sites}
          selectedIds={memberSites.data?.siteIds ?? []}
          onChange={(siteIds) => void save(siteIds)}
          disabled={setSites.isPending || !member.isActive || locked}
        />
      )}
    </div>
  )
}
