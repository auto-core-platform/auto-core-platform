import { matchPath, Navigate } from 'react-router-dom'
import { isMechanicProfile } from '@/access/access'
import { AccessLoadFailed } from '@/access/AccessLoadFailed'
import { useAuthSession } from '@/api/auth-session'
import { useAuth } from '@/auth/AuthProvider'
import { useAccess } from '@/access/use-access'
import { PageLoader } from '@/components/ui/PageLoader'
import { APP_ROUTE_PATHS, isKnownAppPath } from '@/lib/app-route-paths'
import { isMechanicPath } from '@/lib/shell-paths'

const MECHANIC_DETAIL_PATTERNS = [
  APP_ROUTE_PATHS.tyreStorage,
  APP_ROUTE_PATHS.workshopOrderDetail,
  APP_ROUTE_PATHS.tyreStoragePrepare,
  APP_ROUTE_PATHS.tyreStoragePreparePrint,
  APP_ROUTE_PATHS.tyreStorageDetail,
]

/** Pages a mechanic may open: the mechanic area plus the shared detail pages. */
export function isMechanicAllowedPath(pathname: string): boolean {
  return (
    isMechanicPath(pathname) ||
    MECHANIC_DETAIL_PATTERNS.some((path) => matchPath({ path, end: true }, pathname) !== null)
  )
}

/** Landing page after login or at "/": a stored target wins when the role may open it. */
export function resolveLandingPath(mechanic: boolean, from?: string): string {
  const known = from && isKnownAppPath(from) ? from : null
  if (mechanic) {
    return known && isMechanicAllowedPath(known) ? known : '/mechanic/queue'
  }
  return known && !isMechanicPath(known) ? known : APP_ROUTE_PATHS.dashboard
}

/** Waits for the permission answer, then sends the member to their role's landing page. */
export function RoleLandingRedirect({ from }: { from?: string }) {
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (!access.ready) return <PageLoader />
  return <Navigate to={resolveLandingPath(isMechanicProfile(access), from)} replace />
}

/**
 * After sign-in: members with an active tenant wait for their role; everyone else (inactive tenant,
 * revoked session, failed session call, platform-only admin) goes on as before so the app gates decide.
 */
export function PostLoginRedirect({ from }: { from?: string }) {
  const { user } = useAuth()
  const session = useAuthSession(user?.uid ?? user?.email ?? null, Boolean(user))
  if (session.isPending && !session.data) return <PageLoader />
  if (session.isError || !session.data?.activeTenant) {
    return <Navigate to={from && isKnownAppPath(from) ? from : APP_ROUTE_PATHS.home} replace />
  }
  return <RoleLandingRedirect from={from} />
}
