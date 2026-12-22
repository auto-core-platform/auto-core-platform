import * as React from 'react'
import * as Sentry from '@sentry/react'
import { createRoutesFromChildren, matchRoutes, useLocation, useNavigationType } from 'react-router-dom'
import { createSentryOptions } from '@/sentry/config'
import { hasEmailLinkCredential } from '@/sentry/email-link-scrub'
import { isPublicApprovalPath } from '@/lib/public-approval-path'
import { isPublicBookingPath } from '@/lib/public-booking-path'

const baseOptions = createSentryOptions(import.meta.env)

// The approval page carries its token in the URL. It sends no replay, breadcrumbs or traces (ADR-0025 §7).
// The booking page collects name, email and plate: no replay or traces there either.
const isPublicApprovalPage =
  isPublicApprovalPath(window.location.pathname) || isPublicBookingPath(window.location.pathname)

if (baseOptions.dsn && !isPublicApprovalPage) {
  Sentry.init({
    ...baseOptions,
    integrations: [
      Sentry.reactRouterV7BrowserTracingIntegration({
        useEffect: React.useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
      }),
      // The e-mail-link login carries its one-time code in the URL: no replay there (AUT-2739).
      ...(hasEmailLinkCredential(window.location.href)
        ? []
        : [Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true })]),
    ],
  })
}
