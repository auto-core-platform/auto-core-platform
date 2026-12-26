import type { components } from '@/api/generated/openapi'

export type AttendanceHomeSites = components['schemas']['AttendanceHomeSitesDto']

export const ALL_SITES = 'all'

/** The `?site=` value, else the active site, else all; a company with one site is never filtered. */
function resolveSite(data: AttendanceHomeSites | undefined, param: string | null, activeSiteId: string | null): string {
  const sites = data?.sites ?? []
  if (sites.length < 2) return ALL_SITES
  const known = (id: string | null) => id === ALL_SITES || sites.some((site) => site.id === id)
  return [param, activeSiteId].find(known) ?? ALL_SITES
}

/**
 * Site filter of the team attendance (AUT-3027). Someone without a home site counts for every site, as on the
 * workshop board.
 */
export function buildHomeSiteFilter(data: AttendanceHomeSites | undefined, param: string | null, activeSiteId: string | null) {
  const sites = data?.sites ?? []
  const value = resolveSite(data, param, activeSiteId)
  const homes = new Map((data?.employees ?? []).map((employee) => [employee.employeeId, employee]))
  return {
    sites,
    multiSite: sites.length > 1,
    value,
    includes: (employeeId: string) => value === ALL_SITES || (homes.get(employeeId)?.siteId ?? value) === value,
    /** Empty without a home site, as in the CSV. */
    siteName: (employeeId: string) => homes.get(employeeId)?.siteName ?? '',
  }
}
