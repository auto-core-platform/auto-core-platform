import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthSessionTenant } from '@/api/auth-session'
import { GlobalErrorBoundary } from '@/components/GlobalErrorBoundary'
import { NewVersionAvailableBanner } from '@/components/NewVersionAvailableBanner'
import { TyreLabelScanHost } from '@/features/tyre-qr/TyreLabelScanHost'
import { GlobalSearchHost } from '@/components/global-search/GlobalSearchHost'
import { useGlobalSearchShortcut } from '@/hooks/useGlobalSearchShortcut'
import { MechanicPhoneNav } from '@/components/navigation/MechanicPhoneNav'
import { InstallAppButton } from '@/components/pwa/InstallAppButton'
import { IosInstallHintGate } from '@/components/pwa/IosInstallHintGate'
import { Toaster } from '@/components/ui/sonner'
import { ActiveSiteOutlet } from './ActiveSiteGate'
import { MechanicOfflineNotice } from './MechanicOfflineNotice'
import { RealtimeDashboardSyncProvider } from '@/features/realtime/RealtimeDashboardSyncProvider'
import { MechanicArrivalNotices } from '@/features/mechanic-notices/MechanicArrivalNotices'
import { useFocusRescue } from '@/lib/focus-rescue'

const LEGACY_MECHANIC_ID_KEY = 'acp:mechanic-id'

export type MechanicShellProps = {
  activeTenant: AuthSessionTenant | null
  userEmail: string | null
  onSignOut: () => void
  children?: React.ReactNode
}

/** The same live connection as the office shell (AUT-3186); the server sends a mechanic events of own work only. */
export function MechanicShell(props: MechanicShellProps) {
  return (
    <RealtimeDashboardSyncProvider>
      <MechanicShellFrame {...props} />
    </RealtimeDashboardSyncProvider>
  )
}

function MechanicShellFrame({ activeTenant, userEmail, onSignOut, children }: MechanicShellProps) {
  const { t } = useTranslation('common')
  const [searchOpen, setSearchOpen] = useGlobalSearchShortcut()
  useFocusRescue()

  React.useEffect(() => {
    window.localStorage.removeItem(LEGACY_MECHANIC_ID_KEY)
  }, [])

  return (
    <div className="min-h-screen bg-muted/50">
      <NewVersionAvailableBanner />
      <header className="sticky top-0 z-30 border-b border-border bg-card pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-x-2 sm:gap-x-3">
            <span className="font-semibold tracking-tight text-foreground">ACP</span>
            {activeTenant ? (
              <span className="min-w-0 max-w-[10rem] truncate rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {activeTenant.name}
              </span>
            ) : null}
            <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('shell.mechanicBadge')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <InstallAppButton />
            {userEmail ? (
              <span className="hidden max-w-[160px] truncate text-xs text-muted-foreground sm:block">{userEmail}</span>
            ) : null}
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-11 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 active:bg-muted"
            >
              {t('profile.signOut')}
            </button>
          </div>
        </div>
        <MechanicOfflineNotice />
      </header>
      <main id="main-content" tabIndex={-1} className="pb-[var(--phone-nav-h)] focus:outline-none">
        <GlobalErrorBoundary>
          <ActiveSiteOutlet>
            <MechanicArrivalNotices />
            {children}
          </ActiveSiteOutlet>
        </GlobalErrorBoundary>
      </main>
      <GlobalSearchHost open={searchOpen} onOpenChange={setSearchOpen} />
      <TyreLabelScanHost />
      <MechanicPhoneNav onOpenSearch={() => setSearchOpen(true)} onSignOut={onSignOut} />
      <IosInstallHintGate />
      <Toaster />
    </div>
  )
}
