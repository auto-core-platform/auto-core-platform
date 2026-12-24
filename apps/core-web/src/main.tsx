import './instrument'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { reactErrorHandler } from '@sentry/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createAppQueryClient } from '@/api/query-client'
import './index.css'
import App from './App.tsx'
import { AuthProvider } from '@/auth/AuthProvider'
import { ScopeContextGate } from '@/auth/ScopeContextProvider'
import { I18nProvider } from '@/lib/i18n'
import { RateLimitNotice } from '@/components/shell/RateLimitNotice'
import { AppThemeProvider } from '@/components/theme/AppThemeProvider'
import { registerVitePreloadErrorHandler } from '@/lib/chunk-load-recovery'
import { captureInstallPrompt } from '@/pwa/install-prompt'
import { registerServiceWorker } from '@/pwa/register-service-worker'
import { isPublicApprovalPath } from '@/lib/public-approval-path'
import { isPublicBookingPath } from '@/lib/public-booking-path'
import { preloadRouteForPathname } from '@/app/route-chunk-prefetch'
import { PageLoader } from '@/components/ui/PageLoader'

const PublicEstimateApprovalRoot = lazy(() =>
  import('@/pages/public/PublicEstimateApprovalRoot').then((m) => ({
    default: m.PublicEstimateApprovalRoot,
  })),
)

const PublicBookingRoot = lazy(() =>
  import('@/pages/public/PublicBookingRoot').then((m) => ({
    default: m.PublicBookingRoot,
  })),
)

registerVitePreloadErrorHandler()
captureInstallPrompt()
registerServiceWorker()

const queryClient = createAppQueryClient()

// The customer approval link is public: it renders without AuthProvider, App or any auth bootstrap.
const isPublicApproval = isPublicApprovalPath(window.location.pathname)
// The public booking page (/book/<slug>) is public too: no auth bootstrap, no session, no app chrome (ADR-0041 §3).
const isPublicBooking = isPublicBookingPath(window.location.pathname)
if (!isPublicApproval && !isPublicBooking) {
  preloadRouteForPathname(window.location.pathname)
}

createRoot(document.getElementById('root')!, {
  onUncaughtError: reactErrorHandler(),
  onCaughtError: reactErrorHandler(),
  onRecoverableError: reactErrorHandler(),
}).render(
  <StrictMode>
    {isPublicApproval || isPublicBooking ? (
      <I18nProvider>
        <Suspense fallback={<PageLoader />}>
          {isPublicBooking ? <PublicBookingRoot /> : <PublicEstimateApprovalRoot />}
        </Suspense>
      </I18nProvider>
    ) : (
      <I18nProvider>
        <AppThemeProvider>
          <QueryClientProvider client={queryClient}>
            <RateLimitNotice />
            <AuthProvider>
              <ScopeContextGate>
                <App />
              </ScopeContextGate>
            </AuthProvider>
          </QueryClientProvider>
        </AppThemeProvider>
      </I18nProvider>
    )}
  </StrictMode>,
)
