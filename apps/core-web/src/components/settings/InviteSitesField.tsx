import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

import { SiteCheckboxList } from './site-checkbox-list'
import { useAssignableSites } from './use-assignable-sites'

/** "Standorte" field of the invite dialog; the caller preselects the inviter's active site. */
export function InviteSitesField({ selectedIds, onChange }: { selectedIds: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useTranslation('settings')
  const sites = useAssignableSites()

  return (
    <div className='space-y-2'>
      <Label>{t('team.inviteDialog.sites')}</Label>
      {sites.error ? (
        <p className='text-sm text-destructive' role='alert'>
          {getErrorMessage(sites.error, t('team.sites.loadFailed'))}
        </p>
      ) : (
        <SiteCheckboxList
          idPrefix='team-invite'
          sites={sites.sites}
          selectedIds={selectedIds}
          onChange={onChange}
          disabled={sites.isLoading}
        />
      )}
    </div>
  )
}
