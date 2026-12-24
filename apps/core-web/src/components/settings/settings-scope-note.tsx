import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import type { SettingsTab } from '@/pages/settings-page-tabs'

type SettingsScope = 'site' | 'tenant'

/** Settings that are stored per site (`site_id`) or once for the whole tenant (AUT-2155). */
const SETTINGS_SCOPE: Partial<Record<SettingsTab, SettingsScope>> = {
  hours: 'site',
  bays: 'site',
  locations: 'site',
  brands: 'tenant',
  labor: 'tenant',
  assistant: 'tenant',
}

function SiteScopeNote() {
  const { t } = useTranslation('settings')
  const session = useAuthSession()
  const sites = useMySites()
  const setActiveSite = useSetActiveSite()
  const siteList = sites.data ?? []
  const activeSiteId = session.data?.activeSiteId ?? null
  const activeSite = siteList.find((site) => site.id === activeSiteId)

  const handleSwitch = (siteId: string) => {
    if (siteId === activeSiteId) return
    setActiveSite.mutate(siteId, {
      onError: (error: unknown) => toast.error(getErrorMessage(error, t('scopeNote.switchFailed'))),
    })
  }

  if (!activeSite) return null

  return (
    <div
      data-testid='settings-scope-note'
      className='flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm'
    >
      <span className='text-muted-foreground'>{t('scopeNote.site')}</span>
      {siteList.length > 1 ? (
        <Select value={activeSite.id} onValueChange={handleSwitch} disabled={setActiveSite.isPending}>
          <SelectTrigger aria-label={t('scopeNote.switchAria')} className='w-56 max-sm:min-h-11'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {siteList.map((site) => (
              <SelectItem key={site.id} value={site.id}>
                {site.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className='font-medium'>{activeSite.name}</span>
      )}
    </div>
  )
}

/** Header line of a settings page: which site it applies to, or that it applies to all sites. */
export function SettingsScopeNote({ section }: { section: SettingsTab }) {
  const { t } = useTranslation('settings')
  const scope = SETTINGS_SCOPE[section]
  if (scope === 'site') return <SiteScopeNote />
  if (scope === 'tenant') {
    return (
      <p data-testid='settings-scope-note' className='rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground'>
        {t('scopeNote.tenant')}
      </p>
    )
  }
  return null
}
