import { useAuthSession } from '@/api/auth-session'
import type { Employee } from '@/api/employees'
import { useMySites, useSiteDirectory } from '@/api/sites'

import { createSiteId, filterByHomeSite } from './employee-home-site'

type UseEmployeeSitesOptions = {
  employees: Employee[]
  /** `site` value of the list filter. */
  filterValue: string | undefined
  canReadDetails: boolean
  createOpen: boolean
  chosenSiteId: string | undefined
}

/** Home sites in the employee list and create dialog. Companies with one site get nothing of it. */
export function useEmployeeSites({ employees, filterValue, canReadDetails, createOpen, chosenSiteId }: UseEmployeeSitesOptions) {
  const directory = useSiteDirectory().data ?? []
  const multiSite = directory.length > 1
  // Only the caller's own sites can be assigned.
  const ownSites = useMySites(multiSite && createOpen).data ?? []
  const activeSiteId = useAuthSession().data?.activeSiteId ?? null
  // Colleague view (AUT-3057): the API sends no home sites.
  const showList = multiSite && canReadDetails
  const filter = showList ? directory.find((site) => site.id === filterValue)?.id : undefined

  return {
    showList,
    filter,
    filterOptions: showList ? directory : undefined,
    rows: filterByHomeSite(employees, filter),
    showField: multiSite,
    createOptions: ownSites,
    createSiteId: multiSite ? createSiteId(chosenSiteId ?? '', activeSiteId, ownSites) : '',
  }
}
