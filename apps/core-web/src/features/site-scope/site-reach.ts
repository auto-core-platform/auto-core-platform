import { parseVehicleKind } from '@/lib/vehicle-kind'

/**
 * How far a list reaches when it does not follow the active site: the whole tenant, or every site of the user.
 * Lists that follow the active site have no reach (null).
 */
export type SiteReach = 'tenant' | 'own-sites'

/** Lists whose API reads the whole tenant (AUT-2866). Everything not named here or below follows the active site. */
const TENANT_WIDE_PATHS = new Set([
  '/purchase-bills',
  '/customers',
  '/vendors',
  '/vehicles/pickerl-due',
  '/finance/payables',
  '/finance/bank-reconciliation',
])

/** `href` is a list URL, as dashboard cards and widgets store it. */
export function siteReachOfHref(href: string, readsAllInvoiceSites: boolean): SiteReach | null {
  const { pathname, searchParams } = new URL(href, 'http://localhost')
  // ADR-0022: without `invoice.read.all_sites` the invoices are those of the user's sites.
  if (pathname === '/sales/invoices') return readsAllInvoiceSites ? 'tenant' : 'own-sites'
  // Open items are read for every site of the user, not for the active one.
  if (pathname === '/finance/receivables') return 'own-sites'
  // Leave and its open requests are those of the user's sites (AUT-4928).
  if (pathname === '/hr/leave') return 'own-sites'
  // Warranty claims are listed for every site of the user (AUT-4231).
  if (pathname === '/workshop/warranty-claims') return 'own-sites'
  // Customer vehicles belong to the tenant; stock on a lot is read for the user's sites.
  if (pathname === '/vehicles') return parseVehicleKind(searchParams.get('kind')) === 'stock' ? 'own-sites' : 'tenant'
  return TENANT_WIDE_PATHS.has(pathname) ? 'tenant' : null
}
