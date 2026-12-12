import * as React from 'react'

import { useAccountingProfiles, useLegalEntities } from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'
import {
  accountingProfilePath,
  buildRevenueGroupAssignments,
} from './revenue-group-assignment'

/** Loads entities + profiles only for roles that may read them; yields null assignments otherwise or while loading. */
export function useRevenueGroupAssignments(groups: readonly RevenueGroup[] | undefined, enabled: boolean) {
  const entitiesQuery = useLegalEntities({ enabled })
  const activeEntities = React.useMemo(
    () => (enabled ? (entitiesQuery.data ?? []).filter((entity) => entity.is_active) : []),
    [enabled, entitiesQuery.data],
  )
  const profileQueries = useAccountingProfiles(activeEntities.map((entity) => entity.id))
  // While a refetch runs (e.g. after creating a group) cached data may predate the new category.
  const profiles = profileQueries.map((query) => (query.isFetching ? undefined : query.data))
  const assignments = buildRevenueGroupAssignments(groups ?? [], activeEntities, profiles)
  const first = activeEntities[0]
  return { assignments, assignPath: first ? accountingProfilePath(first.id) : null }
}
