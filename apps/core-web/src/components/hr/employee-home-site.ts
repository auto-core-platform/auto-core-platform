import type { Employee } from '@/api/employees'

/**
 * Site filter of the employee list (AUT-3063). Someone without a home site counts for every site, as in the team
 * attendance and on the workshop board. A site the filter does not offer filters nothing.
 */
export function filterByHomeSite<T extends Pick<Employee, 'homeSiteId'>>(
  employees: T[],
  siteId: string | undefined,
): T[] {
  if (!siteId) return employees
  return employees.filter((employee) => (employee.homeSiteId ?? siteId) === siteId)
}

/** The site the create dialog shows and sends: the chosen one, else the active one if it can be chosen. */
export function createSiteId(chosen: string, activeSiteId: string | null, sites: readonly { id: string }[]): string {
  if (chosen) return chosen
  return sites.find((site) => site.id === activeSiteId)?.id ?? ''
}
