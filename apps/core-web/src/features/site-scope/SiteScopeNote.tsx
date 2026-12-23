import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useMySites, useSiteDirectory } from '@/api/sites'
import { siteReachOfHref, type SiteReach } from '@/features/site-scope/site-reach'
import { cn } from '@/lib/utils'

/** Which note to show; null with one site, or while the site lists are not loaded. */
function useSiteScopeNoteKey(reach: SiteReach) {
  const tenantSites = useSiteDirectory().data?.length ?? 0
  const ownSites = useMySites(reach === 'own-sites').data?.length ?? 0
  if (tenantSites < 2) return null
  if (reach === 'tenant') return 'siteScope.all'
  if (ownSites < 2) return null
  return ownSites < tenantSites ? 'siteScope.mine' : 'siteScope.all'
}

function SiteScopeLine({ reach, className }: { reach: SiteReach; className?: string }) {
  const { t } = useTranslation('common')
  const key = useSiteScopeNoteKey(reach)
  if (!key) return null
  return (
    <p className={cn('text-xs font-normal text-muted-foreground', className)} data-testid="site-scope-note">
      {t(key)}
    </p>
  )
}

/** "Alle Standorte" under a card or list whose numbers do not follow the active site (AUT-2866). */
export function SiteScopeNote({ href, className }: { href: string; className?: string }) {
  const readsAllInvoiceSites = can(useAccess(), 'invoice.read.all_sites')
  const reach = siteReachOfHref(href, readsAllInvoiceSites)
  return reach ? <SiteScopeLine reach={reach} className={className} /> : null
}

/** The note of the list the user is looking at. */
export function ListSiteScopeNote() {
  const { pathname, search } = useLocation()
  return <SiteScopeNote href={`${pathname}${search}`} />
}
