import * as React from 'react'
import type { ReactNode } from 'react'
import * as Sentry from '@sentry/react'
import { Routes, useLocation } from 'react-router-dom'
import { RoutePendingFallback } from './RoutePendingFallback'

// Names pageload and navigation transactions by route pattern; a no-op while Sentry is off.
export const SentryRoutes = Sentry.withSentryReactRouterV7Routing(Routes)

export function AnimatedRouteTreeShell({ children }: { children: ReactNode }) {
  const location = useLocation()

  return (
    <React.Suspense fallback={<RoutePendingFallback pathname={location.pathname} />}>
      <SentryRoutes location={location}>{children}</SentryRoutes>
    </React.Suspense>
  )
}
