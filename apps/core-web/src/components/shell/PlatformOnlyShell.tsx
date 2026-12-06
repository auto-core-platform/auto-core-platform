import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { usePlatformSession } from '@/api/platform-tenants'
import { AuthSessionRevokedRedirect } from '@/components/shell/AuthSessionRevokedRedirect'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { Toaster } from '@/components/ui/sonner'
import { PlatformTenantsPage } from '@/app/lazy-app-pages'

/**
 * AUT-1504: shell of a super admin without any active tenant membership (e.g. the own tenant was deactivated).
 * It depends on the platform session only, so the operator can always reactivate a tenant.
 */
export function PlatformOnlyShell({ signOutUser }: { signOutUser: () => Promise<void> }) {
  const { t } = useTranslation('common')
  const platformSession = usePlatformSession(true)

  if (platformSession.isPending) {
    return <PageLoader />
  }
  if (platformSession.isError || platformSession.data.platformRole !== 'SUPER_ADMIN') {
    return <AuthSessionRevokedRedirect signOutUser={signOutUser} />
  }

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-4 px-4 py-4">
      <div className="flex justify-end">
        <Button variant="outline" className="min-h-11" onClick={() => void signOutUser()}>
          {t('profile.signOut')}
        </Button>
      </div>
      <React.Suspense fallback={<PageLoader />}>
        <PlatformTenantsPage platformSession={{ platformRole: platformSession.data.platformRole }} />
      </React.Suspense>
      <Toaster />
    </div>
  )
}
