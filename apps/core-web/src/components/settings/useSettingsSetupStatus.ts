import * as React from 'react'

import {
  useAccountingProfiles,
  useAdminSites,
  useLegalEntities,
} from '@/api/site-admin'
import type { SettingsTab } from '@/pages/settings-page-tabs'
import { buildSetupStatus, type SetupStatus } from './settings-setup-status'

/** Only queries the sources of tabs the user may open, so roles without access trigger no extra 403. */
export function useSettingsSetupStatus(visibleTabs: readonly SettingsTab[]): SetupStatus {
  const canSeeEntities = visibleTabs.includes('legal-entities')
  const canSeeSites = visibleTabs.includes('sites')
  const entitiesQuery = useLegalEntities({ enabled: canSeeEntities })
  const sitesQuery = useAdminSites(true, { enabled: canSeeSites })
  const entities = canSeeEntities ? entitiesQuery.data : undefined
  const sites = canSeeSites ? sitesQuery.data : undefined
  const activeEntityIds = React.useMemo(
    () => (entities ?? []).filter((entity) => entity.is_active).map((entity) => entity.id),
    [entities],
  )
  const profileQueries = useAccountingProfiles(canSeeEntities ? activeEntityIds : [])
  const profileData = profileQueries.map((query) => query.data)

  return buildSetupStatus({ entities, sites, profiles: profileData })
}
