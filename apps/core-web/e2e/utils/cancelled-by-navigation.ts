import type { Page, Request } from '@playwright/test'

/**
 * Tells whether a failed request only failed because the page was left: a new document (`goto`, `reload`, link) cancels
 * everything the old one still loads, also script chunks and data fetched in advance. Nobody sees that, and it depends on
 * timing. A request of the current document still counts, also when the page itself cancels it, and so does every other
 * network error. Create it together with the error tracker.
 */
export function cancelledByNavigation(page: Page) {
  let navigated = false
  let ofThisDocument = new WeakSet<Request>()
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      navigated = true
      ofThisDocument = new WeakSet([request])
    } else {
      ofThisDocument.add(request)
    }
  })
  return (request: Request) => navigated && !ofThisDocument.has(request) && request.failure()?.errorText === 'net::ERR_ABORTED'
}
