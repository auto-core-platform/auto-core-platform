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
