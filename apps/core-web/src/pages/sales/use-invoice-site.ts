import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import type { Invoice } from '@/api/types'

export type InvoiceSiteState = {
  /** The invoice belongs to another site than the active one (AUT-2848): site-bound reads and payments would 404. */
  isOtherSite: boolean
  siteId: string | null
  siteName: string | null
  /** The member may activate the invoice's site. */
  canSwitch: boolean
  /** The tenant has more than one site: the site is worth showing. */
  multiSite: boolean
}

export function resolveInvoiceSiteState(
  invoice: Pick<Invoice, 'site_id' | 'site'> | undefined,
  activeSiteId: string | null,
  sites: { id: string; name: string }[],
): InvoiceSiteState {
  const siteId = invoice?.site_id ?? null
  const mine = sites.find((site) => site.id === siteId)
  return {
    isOtherSite: Boolean(siteId && activeSiteId && siteId !== activeSiteId),
    siteId,
    siteName: invoice?.site?.name ?? mine?.name ?? null,
    canSwitch: Boolean(mine),
    multiSite: sites.length > 1,
  }
}

/** Where the invoice lives compared with the active site; reads only the cached session and site list. */
export function useInvoiceSite(invoice: Pick<Invoice, 'site_id' | 'site'> | undefined): InvoiceSiteState {
  const session = useAuthSession()
  const sites = useMySites()
  return resolveInvoiceSiteState(invoice, session.data?.activeSiteId ?? null, sites.data ?? [])
}
