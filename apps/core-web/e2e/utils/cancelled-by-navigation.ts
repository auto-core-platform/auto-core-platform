import type { Page, Request } from '@playwright/test'

/**
 * Tells whether a failed request only failed because the page was left: a new document (`goto`, `reload`, link) cancels
 * everything the old one still loads, also script chunks and data fetched in advance. Nobody sees that, and it depends on
 * timing. A request of the current document still counts, also when the page itself cancels it, and so does every other
 * network error. Create it together with the error tracker.
 */
export function cancelledByNavigation(page: Page) {
  let navigated = false
  // The old document runs on and sends requests until the new one arrives (`framenavigated`).
  let leaving: Request | undefined
  let ofThisDocument = new WeakSet<Request>()
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      navigated = true
      leaving = request
      ofThisDocument = new WeakSet([request])
    } else if (!leaving) {
      ofThisDocument.add(request)
    }
  })
  page.on('framenavigated', (frame) => {
    // Also emitted when the old document only changes its own address (`history.replaceState`).
    if (frame === page.mainFrame() && frame.url().split('#')[0] === leaving?.url().split('#')[0]) leaving = undefined
  })
  // The navigation itself failed (a download, for example), so the page stays.
  page.on('requestfailed', (request) => {
    if (request === leaving) leaving = undefined
  })
  return (request: Request) => navigated && !ofThisDocument.has(request) && request.failure()?.errorText === 'net::ERR_ABORTED'
}
