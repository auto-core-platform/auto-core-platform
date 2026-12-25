import type { BrowserContext, Page, Request } from 'playwright/test'
import { UNMOCKED_API_HEADER } from '../vite-plugins/e2e-mark-unmocked-api'
import { isShellApiDefault } from '../vite-plugins/e2e-shell-api-defaults'

/** Annotation type under which reporter.mjs finds the requests of a test. */
export const UNMOCKED_API_ANNOTATION = 'unmocked-api'
/** Upper limit for the wait after a test. Only a request that a spec leaves unanswered on purpose takes the whole time. */
const SETTLE_MS = 1_000
/** /api on the web servers of the UI tests. Other hosts (error reporting) are not meant. */
const WEB_SERVER_API = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api\//
/** The request that ends flushPage(). Not under /api, so it is never recorded. */
const FLUSH_PATH = '/__e2e-flush'

type RecordedContext = Pick<BrowserContext, 'on' | 'route' | 'pages'>

/**
 * Records the /api requests of a context that no mock answered. Two sources:
 * - A route on the context. Playwright asks it last, after every mock, so what arrives here has none. This does not depend on
 *   the answer: a request that a navigation cancels is recorded too, in every run.
 * - The 502 that the web server marked. Finds what `route.continue()` sent past the other routes. A 502 from `route.fulfill`
 *   has no mark.
 */
export function recordUnmockedApi(context: RecordedContext) {
  const open = new Set<Request>()
  const unmocked = new Set<string>()
  const withQuery = new Set<string>()
  let started = 0
  let onSettled = () => {}
  const close = (request: Request) => {
    if (open.delete(request) && open.size === 0) onSettled()
  }
  // The path only: query values can be long and differ between runs.
  const add = (request: Request) => {
    const { pathname, search } = new URL(request.url())
    const name = `${request.method()} ${pathname}`
    unmocked.add(name)
    if (search) withQuery.add(name)
  }

  // A live backend answers what the specs do not mock.
  if (process.env.E2E_LIVE_BACKEND !== 'true') {
    context
      .route(WEB_SERVER_API, async (route, request) => {
        if (!isShellApiDefault(request.method(), new URL(request.url()).pathname)) add(request)
        await route.fallback()
      })
      // Playwright adds the route at once; the promise only fails when the context is already closed.
      .catch(() => undefined)
    context.route(new RegExp(`${FLUSH_PATH}$`), (route) => route.fulfill({ status: 204 })).catch(() => undefined)
  }
  context.on('request', (request) => {
    if (!new URL(request.url()).pathname.startsWith('/api/')) return
    open.add(request)
    started++
  })
  context.on('response', (response) => {
    const request = response.request()
    if (response.status() === 502 && response.headers()[UNMOCKED_API_HEADER]) add(request)
    close(request)
  })
  context.on('requestfailed', close)
  // A closed page or context does not report its open requests as failed.
  const forget = (page?: Page) => {
    for (const request of open) if (!page || pageOf(request) === page) close(request)
  }
  context.on('page', (page) => page.on('close', () => forget(page)))
  context.on('close', () => forget())

  const answered = () =>
    new Promise<void>((resolve) => {
      onSettled = resolve
      if (open.size === 0) resolve()
    })

  /** Until no request is open and the pages started no new one. One that is already answered counts too: its answer can start the next. */
  async function settleOpen(isOver: () => boolean) {
    let before: number
    do {
      before = started
      await answered()
      await Promise.all(context.pages().map(flushPage))
    } while (started > before && !isOver())
  }

  return {
    /** The recorded requests that had a query: a mock for the bare path does not match them. */
    withQuery,
    /**
     * Call it after the test body, with the context still open: a passing test often ends before the page sent its last
     * request or before the 502 arrives, and that is the case to make visible.
     */
    async settle(): Promise<string[]> {
      let over = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          over = true
          resolve()
        }, SETTLE_MS)
      })
      await Promise.race([settleOpen(() => over), limit])
      clearTimeout(timer)
      return [...unmocked].sort()
    },
  }
}

/** The page of a request; null for a service worker and for a navigation that has no page yet. */
function pageOf(request: Request): Page | null {
  try {
    return request.frame().page()
  } catch {
    return null
  }
}

/**
 * Lets React run the effects of its last render, which send requests, and waits until Playwright has reported these requests.
 * It reports a request only when the browser has stopped it for the mocks, on a slow machine long after the page sent it. It
 * keeps the order: when a request sent last is answered, all earlier ones are reported. Only a file upload can come later,
 * because the browser reads the file first.
 */
async function flushPage(page: Page) {
  const flush = async (path: string) => {
    // A message, because a spec can stop timers with page.clock.
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => resolve()
      port2.postMessage(null)
    })
    await fetch(path)
  }
  // The page can navigate or close meanwhile, and about:blank cannot fetch a path.
  await page.evaluate(flush, FLUSH_PATH).catch(() => undefined)
}
