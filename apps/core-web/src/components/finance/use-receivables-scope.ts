import { useMemo } from 'react'
import { useMySites } from '@/api/sites'

export type ScopeOption = { id: string; name: string }

/** A choice exists only with at least two entries. */
const choice = (options: ScopeOption[]) => (options.length > 1 ? options : [])

/**
 * Sites and companies the open items can be narrowed to: the user's own sites, which are the ones the API reads.
 * Each list is empty while there is nothing to choose.
 */
export function useReceivablesScope(): { sites: ScopeOption[]; companies: ScopeOption[] } {
  const mine = useMySites().data
  return useMemo(() => {
    const own = mine ?? []
    const companies = new Map(own.map((site) => [site.legalEntityId, site.legalEntityName ?? site.name]))
    return {
      sites: choice(own.map(({ id, name }) => ({ id, name }))),
      companies: choice([...companies].map(([id, name]) => ({ id, name }))),
    }
  }, [mine])
}
