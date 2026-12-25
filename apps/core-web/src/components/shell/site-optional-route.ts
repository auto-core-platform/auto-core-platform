import { can, type Access } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const SITE_OPTIONAL_PATHS = new Set([`${APP_ROUTE_PATHS.settings}/sites`, `${APP_ROUTE_PATHS.settings}/team`])

/**
 * AUT-3393: the pages that assign sites stay usable without a site for whoever may assign them (owners and
 * admins), so they can give one back to themselves or others.
 */
export function isSiteOptionalRoute(pathname: string, access: Access | null | undefined): boolean {
  if (!can(access, 'site.membership.manage')) return false
  return SITE_OPTIONAL_PATHS.has(pathname.replace(/\/+$/, ''))
}
