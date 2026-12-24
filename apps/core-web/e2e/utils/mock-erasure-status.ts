import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { erasureStatus } from './erasure-status-data'

/** The consent tab and the erase dialog of an admin read this status (AUT-2819). */
export async function mockErasureStatus(page: Page, customerId: string) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customerId}/erasure-status`), (route) =>
    route.fulfill({ json: erasureStatus(customerId) }),
  )
}
