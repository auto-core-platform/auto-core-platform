import type { ReactNode } from 'react'
import { PageLoader } from '@/components/ui/PageLoader'
import { canAny, type PermissionId } from './access'
import { AccessLoadFailed } from './AccessLoadFailed'
import { NoAccessState } from './NoAccessState'
import { useAccess } from './use-access'

/**
 * Route guard: renders the view only while the member holds one of the permissions. When access is lost the view
 * closes to the no-access state; a hidden link alone is not enough.
 */
export function RequirePermission({
  anyOf,
  fallback = <NoAccessState />,
  children,
}: {
  anyOf: readonly PermissionId[]
  fallback?: ReactNode
  children: ReactNode
}) {
  const access = useAccess()
  if (access.failed) return <AccessLoadFailed />
  if (!access.ready) return <PageLoader />
  return canAny(access, anyOf) ? <>{children}</> : <>{fallback}</>
}
