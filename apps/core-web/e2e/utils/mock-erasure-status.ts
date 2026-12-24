import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

/** Answer of `GET /api/customers/:id/erasure-status`: nothing open, no request recorded. */
export function erasureStatus(customerId: string, overrides: Record<string, unknown> = {}) {
  return {
    customerId,
    state: 'ELIGIBLE',
    erased: false,
    erasureRequestedAt: null,
    erasureResponseDueAt: null,
    erasureResponseCompletedAt: null,
    blockers: { blocked: false, totalCount: 0, totalAmount: '0.00', currency: 'EUR', items: [], countsByCategory: {} },
    tasks: [],
    ...overrides,
  }
}

/** The consent tab and the erase dialog of an admin read this status (AUT-2819). */
export async function mockErasureStatus(page: Page, customerId: string) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}/erasure-status`), (route) =>
    route.fulfill({ json: erasureStatus(customerId) }),
  )
}
