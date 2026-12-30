// Side effect: installs the back/forward guard listener before the router's own.
import '@/lib/navigation-guard'
import {
  BrowserRouter as Router,
  Navigate,
  Route,
  Routes,
  useLocation,
  type Location,
} from 'react-router-dom'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { resolveAuthBootstrapScreen } from '@/components/shell/auth-bootstrap-screen'
import { ShellSessionLoadFailed } from '@/components/shell/ShellSessionLoadFailed'
import { resolveAuthenticatedSessionGate } from '@/components/shell/authenticated-app-session-gate'
import type { CheckInOfflinePurgePrompt } from '@/components/shell/ShellPurgePrompt'
import { ClientSessionLoadingScreen } from '@/components/shell/ClientSessionLoadingScreen'
import { ActiveSiteGateProvider, ActiveSiteOutlet } from '@/components/shell/ActiveSiteGate'
import { isSiteOptionalRoute } from '@/components/shell/site-optional-route'
import { useUserChangeOfflinePurge } from '@/components/shell/use-user-change-purge-prompt'
import { setShownTenantId } from '@/api/tenant-write-context'
import { TenantContextMismatchDialog } from '@/components/shell/TenantContextMismatchDialog'
import { PushLinkGate, useShellPush, useSignOutRequest, useTenantSwitch } from '@/components/shell/use-shell-push'
import { MechanicShell } from '@/components/shell/MechanicShell'
import { TyreLabelScanHost } from '@/features/tyre-qr/TyreLabelScanHost'
import { StaffTaskDialogGate } from '@/components/tasks/StaffTaskDialogGate'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'
import type { components } from '@/api/generated/openapi'
import { restoreShownTenant, useAuthSession, useSwitchTenant, type AuthSession, type AuthSessionMembership, type AuthSessionTenant } from '@/api/auth-session'
import { useMySites, useSetActiveSite, type MeSite } from '@/api/sites'
import { Toaster } from '@/components/ui/sonner'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { useAuth } from '@/auth/AuthProvider'
import { useClientSessionGeneration, useClientSessionResetting } from '@/auth/client-session-reset'
import { isFirebaseEmailLinkSignInUrl } from '@/auth/landing-demo-email-link'
import { AdminPhoneNav } from '@/components/navigation/AdminPhoneNav'
import { IosInstallHintGate } from '@/components/pwa/IosInstallHintGate'
import { AppSidebar } from '@/components/navigation/AppSidebar'
import { useRouteSidebarOpen } from '@/components/navigation/sidebar-state'
import { GlobalSearchHost } from '@/components/global-search/GlobalSearchHost'
import { useGlobalSearchShortcut } from '@/hooks/useGlobalSearchShortcut'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { RealtimeDashboardSyncProvider } from '@/features/realtime/RealtimeDashboardSyncProvider'
import { SavedViewRenameHost } from '@/features/saved-views/SavedViewRenameHost'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { ensureCustomerSearchI18n } from '@/components/sales/customer-search-i18n'
import { generateId } from '@/lib/id'
import { useFocusRescue } from '@/lib/focus-rescue'
import {
  APP_ROUTE_PATHS,
  LANDING_DEMO_SIGN_IN_FINISH_ALT_PATH,
  LOGIN_PATH,
  MECHANIC_ROUTE_PATHS,
  isKnownAppPath,
} from '@/lib/app-route-paths'
import { isMechanicPath, isPlatformPath } from '@/lib/shell-paths'
import { isMechanicAllowedPath, PostLoginRedirect } from '@/lib/post-login-path'
import { GlobalErrorBoundary } from '@/components/GlobalErrorBoundary'
import { NewVersionAvailableBanner } from '@/components/NewVersionAvailableBanner'
import { RouteTitle } from '@/components/RouteTitle'
import { PageBreadcrumbsProvider, PageContainerWithBreadcrumbs } from '@/components/layout/PageBreadcrumbs'
import { PageLoader } from '@/components/ui/PageLoader'
import { Button } from '@/components/ui/button'
import { hasNoAccess, isMechanicProfile } from '@/access/access'
import { AccessLoadFailed } from '@/access/AccessLoadFailed'
import { NoAccessState } from '@/access/NoAccessState'
import { useAccess } from '@/access/use-access'
import { PermissionsSync } from '@/access/PermissionsSync'
import { AppRoutes, MechanicRoutes } from '@/app/AppRouteTree'
import { useBootstrapPrefetch } from '@/auth/bootstrap-prefetch'
import { InvoiceDraftEditorNavigationHost } from '@/pages/sales/invoice-draft-editor-navigation'
import { MechanicAccessDeniedPage, NotFoundPage } from '@/app/lazy-app-pages'
import { GlobalShortcutLayer } from '@/features/shortcuts/GlobalShortcutLayer'
import { UndoEligibleEntrySessionSync } from '@/features/interaction/use-undo-eligible-entry'
import LoginPage from '@/pages/LoginPage'
import { getHttpErrorStatus } from '@/lib/error-utils'

const LandingDemoEmailLinkCompletionPage = React.lazy(
  () => import('@/pages/LandingDemoEmailLinkCompletionPage'),
)
const PlatformOnlyShell = React.lazy(() =>
  import('@/components/shell/PlatformOnlyShell').then((m) => ({
    default: m.PlatformOnlyShell,
  })),
)
const CheckInOfflinePurgeDialog = React.lazy(() =>
  import('@/features/workshop/check-in/CheckInOfflinePurgeDialog').then((m) => ({
    default: m.CheckInOfflinePurgeDialog,
  })),
)
const BoardHandoverHost = React.lazy(() =>
  import('@/features/actions/BoardHandoverHost').then((m) => ({
    default: m.BoardHandoverHost,
  })),
)
const CreditLimitDialog = React.lazy(() =>
  import('@/pages/sales-orders/CreditLimitDialog').then((m) => ({
    default: m.CreditLimitDialog,
  })),
)
const BringQuestionDialog = React.lazy(() =>
  import('@/components/workshop/bring-time/BringQuestionDialog').then((m) => ({
    default: m.BringQuestionDialog,
  })),
)
const ShellPurgePrompt = React.lazy(() =>
  import('@/components/shell/ShellPurgePrompt').then((m) => ({
    default: m.ShellPurgePrompt,
  })),
)

function AppMain() {
  useFocusRescue()
  const { pathname } = useLocation()
  const access = useAccess()
  return (
    <SidebarInset id="main-content" tabIndex={-1} className="min-w-0 pb-[max(env(safe-area-inset-bottom,0px),var(--phone-nav-h))] has-data-document-canvas:overflow-x-clip has-data-document-canvas:bg-canvas">
      <header className="sticky top-0 z-10 flex min-h-12 shrink-0 items-center gap-2 border-b border-border bg-background pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] pt-[env(safe-area-inset-top,0px))]">
        <SidebarTrigger className="-ml-1" />
      </header>
      <PageBreadcrumbsProvider>
        <PageContainerWithBreadcrumbs>
          <InvoiceDraftEditorNavigationHost />
          <GlobalErrorBoundary>
            <ActiveSiteOutlet siteOptional={isSiteOptionalRoute(pathname, access)}>
              <AppRoutes />
            </ActiveSiteOutlet>
          </GlobalErrorBoundary>
        </PageContainerWithBreadcrumbs>
      </PageBreadcrumbsProvider>
      <Toaster />
      <React.Suspense fallback={null}>
        <BoardHandoverHost />
        <CreditLimitDialog />
        <BringQuestionDialog />
      </React.Suspense>
    </SidebarInset>
  )
}

type AppShellProps = {
  userId?: string
  userEmail: string | null
  platformRole: string | null
  activeTenant: AuthSessionTenant | null
  activeRole: components['schemas']['TenantMemberRole'] | null
  memberships: AuthSessionMembership[]
  activeSiteId: string | null
  sites: MeSite[]
  isLoadingSites: boolean
  isSwitchingTenant: boolean
  isSwitchingSite: boolean
  onSwitchTenant: (tenantId: string) => void
  onSwitchSite: (siteId: string) => void
  onSignOut: () => void
}

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server'
  const stored = window.localStorage.getItem('deviceId')
  if (stored) return stored
  const newId = generateId()
  window.localStorage.setItem('deviceId', newId)
  return newId
}

function AppShell({
  userId,
  userEmail,
  platformRole,
  activeTenant,
  activeRole,
  memberships,
  activeSiteId,
  sites,
  isLoadingSites,
  isSwitchingTenant,
  isSwitchingSite,
  onSwitchTenant,
  onSwitchSite,
  onSignOut,
}: AppShellProps) {
  const { t } = useTranslation('common')
  const [deviceId] = React.useState(getOrCreateDeviceId)

  const effectiveUserKey = userId ?? userEmail ?? `anon-${deviceId}`
  const activeTenantId = activeTenant?.id ?? null
  const [searchOpen, setSearchOpen] = useGlobalSearchShortcut()
  const [sidebarOpen, setSidebarOpen] = useRouteSidebarOpen()

  return (
    <SavedViewsProvider userKey={effectiveUserKey} tenantId={activeTenantId}>
      <DashboardWidgetsProvider userKey={effectiveUserKey} tenantId={activeTenantId}>
        <RealtimeDashboardSyncProvider activeSiteId={activeSiteId}>
          <>
            <NewVersionAvailableBanner />
            <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
              <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
              >
                {t('shell.skipToMainContent')}
              </a>

              <AppSidebar
                userEmail={userEmail}
                platformRole={platformRole}
                activeTenant={activeTenant}
                activeRole={activeRole}
                memberships={memberships}
                activeSiteId={activeSiteId}
                sites={sites}
                isLoadingSites={isLoadingSites}
                isSwitchingTenant={isSwitchingTenant}
                isSwitchingSite={isSwitchingSite}
                onOpenSearch={() => setSearchOpen(true)}
                onSwitchTenant={onSwitchTenant}
                onSwitchSite={onSwitchSite}
                onSignOut={onSignOut}
              />

              <GlobalSearchHost open={searchOpen} onOpenChange={setSearchOpen} />
              <TyreLabelScanHost />
              <StaffTaskDialogGate />
              <EntityActionConfirmHost />
              <SavedViewRenameHost />
              <IosInstallHintGate />
              <UndoEligibleEntrySessionSync />
              <GlobalShortcutLayer userKey={effectiveUserKey} />
              <AppMain />
              <AdminPhoneNav platformRole={platformRole} onOpenSearch={() => setSearchOpen(true)} />
            </SidebarProvider>
          </>
        </RealtimeDashboardSyncProvider>
      </DashboardWidgetsProvider>
    </SavedViewsProvider>
  )
}

// ─── Shell Router ─────────────────────────────────────────────────────────────

const ADMIN_HOME_PATH = APP_ROUTE_PATHS.dashboard
const SUPER_ADMIN_ROLE = 'SUPER_ADMIN'

type ShellRouterProps = AppShellProps & {
  onSignOut: () => void
}

function resolveShellRedirect(input: {
  pathname: string
  mechanicMode: boolean
  platformRole: string | null
}): string | null {
  // Frontend-only UX gates. API authorization remains the source of truth.
  const mechanicPath = isMechanicPath(input.pathname)
  const mechanicMode = input.mechanicMode

  if (mechanicMode && input.pathname === APP_ROUTE_PATHS.home) {
    return MECHANIC_ROUTE_PATHS.queue
  }

  if (mechanicPath && !mechanicMode) {
    return ADMIN_HOME_PATH
  }

  if (isPlatformPath(input.pathname) && input.platformRole !== SUPER_ADMIN_ROLE) {
    return ADMIN_HOME_PATH
  }

  return null
}

export function ShellRouter(props: ShellRouterProps) {
  const location = useLocation()
  const access = useAccess()
  const mechanicMode = isMechanicProfile(access)
  const waitingForAccess = !access.ready
  const redirectTo = resolveShellRedirect({
    pathname: location.pathname,
    mechanicMode,
    platformRole: props.platformRole,
  })

  // Shell and redirects depend on the profile: nothing is decided before the API answered.
  if (access.failed) {
    return <AccessLoadFailed />
  }

  if (waitingForAccess) {
    return <PageLoader />
  }

  if (redirectTo) {
    return <Navigate to={redirectTo} replace />
  }

  if (hasNoAccess(access)) {
    return <NoAccessShell onSignOut={props.onSignOut} />
  }

  const mechanicRoute = mechanicMode ? isMechanicAllowedPath(location.pathname) : isMechanicPath(location.pathname)

  if (mechanicMode && !mechanicRoute) {
    return (
      <MechanicShell
        activeTenant={props.activeTenant}
        userEmail={props.userEmail}
        onSignOut={props.onSignOut}
      >
        <React.Suspense fallback={<PageLoader />}>
          <MechanicAccessDeniedPage />
        </React.Suspense>
      </MechanicShell>
    )
  }

  if (mechanicRoute) {
    return (
      <MechanicShell
        activeTenant={props.activeTenant}
        userEmail={props.userEmail}
        onSignOut={props.onSignOut}
      >
        <MechanicRoutes />
      </MechanicShell>
    )
  }

  return <AppShell {...props} />
}

/** A member without any permission gets one short line and a way out, no shell. */
function NoAccessShell({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 px-4">
      <NoAccessState />
      <Button variant="outline" className="min-h-11" onClick={onSignOut}>
        {t('profile.signOut')}
      </Button>
    </div>
  )
}

function LoginRoute() {
  const { user, loading, authInitTimedOut } = useAuth()
  const location = useLocation()
  const emailLinkSignIn =
    typeof globalThis.location !== 'undefined' &&
    isFirebaseEmailLinkSignInUrl(globalThis.location.href)

  const loginBootstrapScreen = resolveAuthBootstrapScreen({
    authInitTimedOut,
    loading,
  })
  if (loginBootstrapScreen) {
    return loginBootstrapScreen
  }

  if (user && !emailLinkSignIn) {
    return <PostLoginRedirect from={(location.state as { from?: Location } | null)?.from?.pathname} />
  }

  if (emailLinkSignIn) {
    return (
      <>
        <GlobalErrorBoundary>
          <React.Suspense fallback={<PageLoader />}>
            <LandingDemoEmailLinkCompletionPage />
          </React.Suspense>
        </GlobalErrorBoundary>
        <Toaster />
      </>
    )
  }

  return (
    <>
      <GlobalErrorBoundary>
        <LoginPage />
      </GlobalErrorBoundary>
      <Toaster />
    </>
  )
}

/** The signed-in shell: tenant, site and sign-out switches, and the order links from web push (ADR-0033). */
function AuthenticatedShell({
  user,
  session,
  signOutUser,
}: {
  user: { uid: string; email: string | null }
  session: AuthSession
  signOutUser: () => Promise<void>
}) {
  const switchTenantMutation = useSwitchTenant()
  const shownTenantId = session.activeTenant.id
  // AUT-3220: writes name the tenant this page shows; the API refuses them once the user works elsewhere.
  React.useEffect(() => {
    setShownTenantId(shownTenantId)
    return () => setShownTenantId(null)
  }, [shownTenantId])
  // Scoped to the active tenant, so after a tenant switch the list of the old tenant is never taken for the new one.
  const mySitesQuery = useMySites(true, session.activeTenant.id)
  const switchSiteMutation = useSetActiveSite()
  const [purgePrompt, setPurgePrompt] =
    React.useState<CheckInOfflinePurgePrompt | null>(null)

  const { completeTenantSwitch, requestTenantSwitch } = useTenantSwitch(
    switchTenantMutation.mutateAsync,
    setPurgePrompt,
  )
  const requestSignOut = useSignOutRequest(signOutUser, setPurgePrompt)
  const pushLink = useShellPush({
    session,
    sites: mySitesQuery.data,
    sitesLoading: mySitesQuery.isFetching,
    requestTenantSwitch,
    switchSite: switchSiteMutation.mutateAsync,
  })

  const switchSite = (siteId: string) => {
    switchSiteMutation.mutateAsync(siteId).catch((error: unknown) => {
      toast.error(shellSwitchSiteFailedMessage(error))
    })
  }

  // While a tenant or site switch is in flight the records of the old context would still be on screen.
  if (switchTenantMutation.isPending || switchSiteMutation.isPending) {
    return <ClientSessionLoadingScreen />
  }

  return (
    <>
      <PermissionsSync />
      <TenantContextMismatchDialog
        shownTenant={session.activeTenant}
        shownSiteId={session.activeSiteId}
        memberships={session.memberships}
        restoreShownTenant={() => restoreShownTenant(shownTenantId)}
      />
      <PushLinkGate resolving={pushLink.resolving}>
        <ActiveSiteGateProvider
          activeSiteId={session.activeSiteId}
          sites={mySitesQuery.data ?? []}
          sitesLoading={mySitesQuery.isLoading}
          sitesFailed={mySitesQuery.isError}
          onPickSite={switchSite}
          onRetrySites={() => {
            void mySitesQuery.refetch()
          }}
        >
          <ShellRouter
            userId={user.uid}
            userEmail={user.email}
            platformRole={session.platformRole ?? null}
            activeTenant={session.activeTenant}
            activeRole={session.activeRole}
            memberships={session.memberships}
            activeSiteId={session.activeSiteId}
            sites={mySitesQuery.data ?? []}
            isLoadingSites={mySitesQuery.isLoading}
            isSwitchingTenant={switchTenantMutation.isPending}
            isSwitchingSite={switchSiteMutation.isPending}
            onSwitchTenant={(tenantId) => {
              void requestTenantSwitch(tenantId)
            }}
            onSwitchSite={switchSite}
            onSignOut={() => {
              void requestSignOut()
            }}
          />
        </ActiveSiteGateProvider>
      </PushLinkGate>
      {purgePrompt && (
        <React.Suspense fallback={null}>
          <ShellPurgePrompt
            prompt={purgePrompt}
            onClose={() => setPurgePrompt(null)}
            onCancel={pushLink.abandon}
            onSwitchFailed={pushLink.abandon}
            completeTenantSwitch={completeTenantSwitch}
            signOutUser={signOutUser}
          />
        </React.Suspense>
      )}
    </>
  )
}

function SignedOutRoute({ location }: { location: Location }) {
  if (!isKnownAppPath(location.pathname)) {
    return (
      <React.Suspense fallback={<PageLoader />}>
        <NotFoundPage />
      </React.Suspense>
    )
  }

  return <Navigate to={LOGIN_PATH} replace state={{ from: location }} />
}

function isTenantlessPlatformRequest(
  sessionQuery: { isError: boolean; error: unknown },
  pathname: string,
): boolean {
  return sessionQuery.isError && getHttpErrorStatus(sessionQuery.error) === 401 && isPlatformPath(pathname)
}

function AuthenticatedApp() {
  const { user, loading, authInitTimedOut, signOutUser } = useAuth()
  const location = useLocation()
  const sessionQuery = useAuthSession(user?.uid ?? user?.email ?? null, Boolean(user))

  useBootstrapPrefetch()

  const bootstrapScreen = resolveAuthBootstrapScreen({
    authInitTimedOut,
    loading,
    awaitingInitialSession: Boolean(user) && sessionQuery.isLoading && !sessionQuery.data,
  })
  if (bootstrapScreen) {
    return bootstrapScreen
  }

  if (!user) {
    return <SignedOutRoute location={location} />
  }

  // A super admin whose tenants are all inactive has no tenant session, but must still reach the platform area.
  if (isTenantlessPlatformRequest(sessionQuery, location.pathname)) {
    return (
      <React.Suspense fallback={<PageLoader />}>
        <PlatformOnlyShell signOutUser={signOutUser} />
      </React.Suspense>
    )
  }

  const sessionGate = resolveAuthenticatedSessionGate(sessionQuery, signOutUser)
  if (sessionGate) {
    return sessionGate
  }

  const session = sessionQuery.data
  if (!session) {
    return <ShellSessionLoadFailed />
  }

  return <AuthenticatedShell user={user} session={session} signOutUser={signOutUser} />
}

function App() {
  const { user } = useAuth()
  const clientSessionResetting = useClientSessionResetting()
  const clientSessionGeneration = useClientSessionGeneration()
  const userChangePurge = useUserChangeOfflinePurge(user?.uid ?? null)

  React.useEffect(() => {
    void ensureCustomerSearchI18n()
  }, [])

  // No stale data from the previous user, tenant or site while the session is being reset.
  if (clientSessionResetting) {
    return <ClientSessionLoadingScreen />
  }

  return (
    <Router useTransitions={false}>
      <RouteTitle />
      <Routes>
        <Route path={LOGIN_PATH} element={<LoginRoute />} />
        <Route path={LANDING_DEMO_SIGN_IN_FINISH_ALT_PATH} element={<LoginRoute />} />
        {/* Remounting on a new generation refetches every page for the new session instead of reusing old data. */}
        <Route path="*" element={<AuthenticatedApp key={clientSessionGeneration} />} />
      </Routes>
      {userChangePurge.summary && (
        <React.Suspense fallback={null}>
          <CheckInOfflinePurgeDialog
            open
            summary={userChangePurge.summary}
            onCancel={userChangePurge.dismiss}
            onConfirm={() => {
              void userChangePurge.discard()
            }}
          />
        </React.Suspense>
      )}
    </Router>
  )
}

export { AppRoutes } from '@/app/AppRouteTree'
export { MechanicShell } from '@/components/shell/MechanicShell'

export default App
