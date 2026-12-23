import type { Connect, Plugin } from 'vite'

/** Set on every /api response that comes from the web server of the UI tests instead of a `page.route` mock. */
export const UNMOCKED_API_HEADER = 'x-e2e-unmocked-api'

/**
 * Marks the requests that reach the /api proxy, so that the UI burn-in can tell its 502 from a 502 that a spec mocks on
 * purpose: the browser answers a mocked request itself, it never gets here. Only playwright.burn-in.config.ts enables it.
 */
export function e2eMarkUnmockedApiPlugin(enabled: boolean): Plugin {
  const mark: Connect.NextHandleFunction = (req, res, next) => {
    // Vite's proxy adds its status and headers to the ones set here.
    if (req.url?.startsWith('/api/')) res.setHeader(UNMOCKED_API_HEADER, 'true')
    next()
  }
  return {
    name: 'e2e-mark-unmocked-api',
    // Both registered in the hook body, so they run before the /api proxy.
    configureServer(server) {
      if (enabled) server.middlewares.use(mark)
    },
    configurePreviewServer(server) {
      if (enabled) server.middlewares.use(mark)
    },
  }
}
