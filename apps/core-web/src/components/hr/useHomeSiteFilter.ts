import { useMemo } from 'react'

import { useAuthSession } from '@/api/auth-session'
import { useHrAttendanceHomeSites } from '@/api/hr'
import { useSearchParamValue } from '@/pages/hr/clock-url-state'

import { buildHomeSiteFilter } from './home-site'

/** Home sites of one day and the chosen site; `?site=` keeps the choice between day and month view. */
export function useHomeSiteFilter(day: string) {
  const { data, isLoading } = useHrAttendanceHomeSites(day)
  const activeSiteId = useAuthSession().data?.activeSiteId ?? null
  const [param, onChange] = useSearchParamValue('site')
  const filter = useMemo(() => buildHomeSiteFilter(data, param, activeSiteId), [data, param, activeSiteId])
  return { ...filter, onChange, isLoading, ready: Boolean(data) }
}

/** The rows of the chosen site, each with its home site name; `loading` also covers the caller's own data. */
export function useHomeSiteRows<T extends { employeeId: string }>(rows: readonly T[], day: string, dataLoading: boolean) {
  const filter = useHomeSiteFilter(day)
  const siteRows = rows
    .filter((row) => filter.includes(row.employeeId))
    .map((row) => ({ ...row, siteName: filter.siteName(row.employeeId) }))
  return { filter, siteRows, loading: dataLoading || filter.isLoading }
}
