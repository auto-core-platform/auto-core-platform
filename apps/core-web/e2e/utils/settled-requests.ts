import { expect, type Page, type Request } from '@playwright/test'

const QUIET_FRAMES = 10

/**
 * Tracks the requests of `page` from now on; the returned function waits until all of them are answered and the page starts
 * no new one for a few frames. Call it before a click, reload or `goto` that leaves the page: the browser cancels what is
 * still loading, and an error tracker (`trackErrors`) then reports a failed request that no user would ever notice.
 *
 * Unlike `waitForLoadState('networkidle')` it also works after the first load. It does not see a request that a timer still
 * holds back (search debounce): wait for that response itself.
 */
export function trackRequests(page: Page) {
  const pending = new Set<Request>()
  page.on('request', (request) => {
    // An event stream stays open for as long as the page does.
    if (request.resourceType() !== 'eventsource') pending.add(request)
  })
  page.on('requestfinished', (request) => pending.delete(request))
  page.on('requestfailed', (request) => pending.delete(request))
  const pendingUrls = () => [...pending].map((request) => request.url())

  return async function requestsSettled() {
    await expect
      .poll(async () => {
        for (let frame = 0; frame < QUIET_FRAMES && pending.size === 0; frame += 1) {
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
        }
        return pendingUrls()
      }, 'requests still running')
      .toEqual([])
  }
}
