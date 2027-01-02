import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

const ZERO = { count: 0, amount: '0.00' }

/** Answers the bill list header sums (AUT-1531); defaults to all zero. */
export async function mockPurchaseInvoiceSummary(
  page: Page,
  body: unknown = { open: ZERO, overdue: ZERO, due_soon: ZERO, skonto: ZERO, pay_week: ZERO, held: ZERO },
  status = 200,
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/summary'), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}
