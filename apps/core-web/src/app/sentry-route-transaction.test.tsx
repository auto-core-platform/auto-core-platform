import * as React from 'react'
import * as Sentry from '@sentry/react'
import { render } from '@testing-library/react'
import {
  MemoryRouter,
  Route,
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { SentryRoutes } from './AnimatedRouteTreeShell'

describe('SentryRoutes', () => {
  afterEach(async () => {
    await Sentry.getClient()?.close()
  })

  it('names the pageload transaction by route pattern', () => {
    Sentry.init({
      dsn: 'https://public@example.ingest.sentry.io/1',
      tracesSampleRate: 1,
      transport: () => ({ send: () => Promise.resolve({}), flush: () => Promise.resolve(true) }),
      integrations: [
        Sentry.reactRouterV7BrowserTracingIntegration({
          useEffect: React.useEffect,
          useLocation,
          useNavigationType,
          createRoutesFromChildren,
          matchRoutes,
          instrumentPageLoad: true,
          instrumentNavigation: false,
        }),
      ],
    })
    const name = Sentry.startSpanManual({ name: 'Pageload', op: 'pageload', forceTransaction: true }, (span) => {
      render(
        <MemoryRouter initialEntries={['/workshop/orders/42']}>
          <SentryRoutes>
            <Route path="/workshop/orders/:id" element={<div>order</div>} />
          </SentryRoutes>
        </MemoryRouter>,
      )
      return (Sentry.spanToJSON(span) as { name?: string; description?: string }).name
    })

    expect(name).toBe('/workshop/orders/:id')
  })
})
