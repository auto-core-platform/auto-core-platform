import type { Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../../src/lib/i18n/constants'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockWorkshopOrder } from './mock-factories'
import { openBillingFromStatus } from './workshop-order-page'
import deWorkshop from '../../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../../locales/en/workshop.json' with { type: 'json' }

export type CheckoutTaskStatus = 'NOT_STARTED' | 'DONE'

export function checkoutTask(id: string, title: string, status: CheckoutTaskStatus) {
  return {
    id,
    title,
    done: status === 'DONE',
    status,
    lineItems: [{ id: `l-${id}`, type: 'LABOR', itemNo: 'LAB', description: title, qty: 1, unitPrice: 50 }],
    mechanicNotes: '',
  }
}

/** Mocks an IN_PROGRESS order with the given tasks and opens its Abrechnung section. */
export async function openAbrechnung(
  page: Page,
  language: 'de' | 'en',
  tasks: Array<{ id: string; title: string; status: CheckoutTaskStatus; extra?: Record<string, unknown> }>,
  ids: { orderId: string; orderNumber: string },
) {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const order = createMockWorkshopOrder({
    id: ids.orderId,
    order_number: ids.orderNumber,
    status: 'IN_PROGRESS',
    tasks: tasks.map((t) => ({ ...checkoutTask(t.id, t.title, t.status), ...t.extra })),
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  )
  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${ids.orderId}`)
  // While a task is open the main action is "Fertigmelden", and the billing opens from the status of the order.
  if (tasks.every((task) => task.status === 'DONE')) {
    await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
  } else {
    await openBillingFromStatus(page, copy.statusMenu.billing)
  }
  return copy
}
