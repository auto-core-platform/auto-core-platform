import type { BrowserContext, Request } from 'playwright/test'
import { UNMOCKED_API_HEADER } from '../vite-plugins/e2e-mark-unmocked-api'

/** Annotation type under which reporter.mjs finds the requests of a test. */
export const UNMOCKED_API_ANNOTATION = 'unmocked-api'
/** The proxy answers within milliseconds. Only a request that a spec leaves unanswered on purpose takes the whole time. */
const SETTLE_MS = 1_000

/**
 * Records the /api requests of a context that no mock answered: the web server marked the response and its proxy found no
 * backend (502). A 502 from `route.fulfill` has no mark.
 */
export function recordUnmockedApi(context: Pick<BrowserContext, 'on'>) {
  const open = new Set<Request>()
  const unmocked = new Set<string>()
  let onSettled = () => {}
  const close = (request: Request) => {
    if (open.delete(request) && open.size === 0) onSettled()
  }

  context.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) open.add(request)
  })
  context.on('response', (response) => {
    const request = response.request()
    // The path only: query values can be long and differ between runs.
    if (response.status() === 502 && response.headers()[UNMOCKED_API_HEADER]) {
      unmocked.add(`${request.method()} ${new URL(request.url()).pathname}`)
    }
    close(request)
  })
  context.on('requestfailed', close)

  return {
    /**
     * Call it after the test body, with the context still open: a passing test often ends before the 502 arrives, and that is
     * the case to make visible.
     */
    async settle(): Promise<string[]> {
      if (open.size > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, SETTLE_MS)
          onSettled = () => {
            clearTimeout(timer)
            resolve()
          }
        })
      }
      return [...unmocked].sort()
    },
  }
}
