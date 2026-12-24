import * as React from 'react'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  siteAdminKeys,
  useAccountingProfiles,
  useLegalEntities,
  useUpdateAccountingProfile,
} from '@/api/site-admin'
import type { RevenueGroup } from '@/api/types'
import { useQueryClient } from '@tanstack/react-query'
import { buildProfileAccountUpdates } from './revenue-group-assignment'

/** Carries a changed revenue group account over to the accounting profiles that still book the old one. */
export function useRevenueGroupProfileSync(group: RevenueGroup, account: string) {
  const access = useAccess()
  const queryClient = useQueryClient()
  const allowed = can(access, 'legal_entity.accounting_profile.update')
  // The account when the dialog opened: stays the reference when a retry follows a half-done save.
  const [initialAccount] = React.useState(group.account_number)
  const changed = account.trim() !== '' && account.trim() !== initialAccount.trim()
  const needed = allowed && changed
  const entitiesQuery = useLegalEntities({ enabled: needed })
  const entities = needed ? (entitiesQuery.data ?? []).filter((entity) => entity.is_active) : []
  const profileQueries = useAccountingProfiles(entities.map((entity) => entity.id))
  const loadFailed = needed && (entitiesQuery.isError || profileQueries.some((query) => query.isError))
  // The dialog then says the profiles stay unchanged, so none is saved, not even the loaded or cached ones.
  const updates = loadFailed
    ? []
    : buildProfileAccountUpdates(group, account, entities, profileQueries.map((query) => query.data))
  const [apply, setApply] = React.useState(true)
  const mutation = useUpdateAccountingProfile()

  /** Saves every listed profile; returns the names of the entities whose profile was not saved. */
  const save = async (): Promise<string[]> => {
    if (!apply) return []
    const results = await Promise.allSettled(
      updates.map(({ entity, expectedVersion, mappingRules }) =>
        mutation.mutateAsync({ legalEntityId: entity.id, expectedVersion, mappingRules }),
      ),
    )
    const failed = updates.filter((_, index) => results[index].status === 'rejected')
    if (failed.length > 0) {
      await queryClient.invalidateQueries({ queryKey: siteAdminKeys.accountingProfiles() })
    }
    return failed.map((update) => update.entity.name)
  }

  return {
    /** The account changed but this role may not edit accounting profiles. */
    blocked: !allowed && changed,
    loading: needed && (entitiesQuery.isLoading || profileQueries.some((query) => query.isLoading)),
    loadFailed,
    updates,
    apply,
    setApply,
    save,
    saving: mutation.isPending,
  }
}
