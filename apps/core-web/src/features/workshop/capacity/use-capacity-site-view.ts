import { useSearchParams } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'

/**
 * Capacity site view filter (AUT-1910): `?siteId=` selects the shown site; the
 * stored active site is never changed from the capacity page.
 */
export function useCapacitySiteView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const session = useAuthSession()
  const sites = useMySites()

  const siteList = sites.data ?? []
  const activeSiteId = session.data?.activeSiteId ?? null
  const activeSite = siteList.find((site) => site.id === activeSiteId)
  const requestedSiteId = searchParams.get('siteId')
  const viewSite =
    requestedSiteId && requestedSiteId !== activeSiteId
      ? siteList.find((site) => site.id === requestedSiteId)
      : undefined

  const selectViewSite = (siteId: string) => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (siteId === activeSiteId) next.delete('siteId')
        else next.set('siteId', siteId)
        return next
      },
      { replace: true },
    )
  }

  return { siteList, activeSiteId, activeSite, viewSite, selectViewSite }
}

export type CapacitySiteView = ReturnType<typeof useCapacitySiteView>
