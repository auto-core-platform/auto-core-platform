import type { Page } from '@playwright/test'

const EMPTY_STATUS = {
  lines: [],
  cancellations: [],
  everythingThere: false,
  canEmail: false,
  phone: null,
  emailSentAt: null,
}

/** AUT-4512: sales order, shortage queue and menu ask for customer parts; by default there are none. */
export async function mockEmptyCounterParts(page: Page) {
  const answers: [RegExp, unknown][] = [
    [/\/api\/counter-parts\/(demand|pickups)(\?.*)?$/, []],
    [/\/api\/counter-parts\/orders\/[^/]+(\?.*)?$/, EMPTY_STATUS],
  ]
  for (const [route, body] of answers) {
    await page.context().route(route, (request) =>
      request.request().method() === 'GET'
        ? request.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
        : request.fallback(),
    )
  }
}
