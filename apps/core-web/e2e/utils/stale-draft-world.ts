import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockWorkshopOrder } from './mock-factories'
import { trackErrors } from './track-errors'

/** Fulfils an API route with a 200 JSON body. */
export async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** Errors of the checkout flow itself; unrelated side widgets of the mocked page answer 502. */
export function flowErrors(page: Page) {
  const errors = trackErrors(page)
  return () => errors.filter((e) => !/^502: |^409: |Failed to load resource/.test(e))
}

/** A completed order; the loaner car line is added to its first task (the line a draft made earlier does not have). */
export function completedOrderWithLoaner(id: string, orderNumber: string, withLoaner = true) {
  const created = createMockWorkshopOrder({ id, order_number: orderNumber, status: 'COMPLETED' })
  if (!withLoaner) return created
  return {
    ...created,
    tasks: created.tasks.map((task, index) =>
      index === 0
        ? {
            ...task,
            lineItems: [
              ...task.lineItems,
              { id: 'line-loaner', type: 'LABOR', itemNo: 'LOAN-1', description: 'Loaner car', qty: 1, unitPrice: 50 },
            ],
          }
        : task,
    ),
  }
}
