import type * as React from 'react'
import { AuthSessionRevokedRedirect } from '@/components/shell/AuthSessionRevokedRedirect'
import { ShellSessionLoadFailed } from '@/components/shell/ShellSessionLoadFailed'
import type { AuthSession } from '@/api/auth-session'
import { isLandingDemoSignInGrantInvalidError } from '@/auth/landing-demo-auth-session-error'
import { isTenantInactiveError } from '@/auth/tenant-inactive-session-error'
import LandingDemoSessionRejectedPage from '@/pages/LandingDemoSessionRejectedPage'
import TenantInactiveNotice from '@/components/shell/TenantInactiveNotice'
import { getHttpErrorStatus } from '@/lib/error-utils'

type SessionQuerySnapshot = {
  isError: boolean
  error: unknown
  data: AuthSession | undefined
}

export function resolveAuthenticatedSessionGate(
  sessionQuery: SessionQuerySnapshot,
  signOutUser: () => Promise<void>,
): React.ReactNode | null {
  if (!sessionQuery.isError) {
    return sessionQuery.data ? null : <ShellSessionLoadFailed />
  }

  if (isLandingDemoSignInGrantInvalidError(sessionQuery.error)) {
    return (
      <LandingDemoSessionRejectedPage onSignOut={() => void signOutUser()} />
    )
  }

  if (isTenantInactiveError(sessionQuery.error)) {
    return <TenantInactiveNotice onSignOut={() => void signOutUser()} />
  }

  if (getHttpErrorStatus(sessionQuery.error) === 401) {
    return <AuthSessionRevokedRedirect signOutUser={signOutUser} />
  }

  return sessionQuery.data ? null : <ShellSessionLoadFailed />
}
