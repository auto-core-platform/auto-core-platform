import type { Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../../src/lib/i18n/constants'
import { AutoCorePage } from '../pom/AutoCorePage'
import type { createMockWorkshopOrder } from './mock-factories'

type MockOrder = ReturnType<typeof createMockWorkshopOrder>

const EMPTY_SEARCH = { labor: [], parts: [], meta: { laborCount: 0, partCount: 0, limit: 20 } }

interface OpenTaskLineEditorOptions {
  width: number
  height: number
  lang: 'de' | 'en'
  taskTitle: string
  /** Current order payload; a getter lets a test change it after a save. */
  getOrder?: () => MockOrder
}

/** Mocks the order page, opens it at the given viewport and expands the task so the line editor is visible. */
export async function openTaskLineEditor(page: Page, order: MockOrder, options: OpenTaskLineEditorOptions) {
  const { width, height, lang, taskTitle, getOrder = () => order } = options
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) =>
    route.fulfill(json(getOrder())),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) => route.fulfill(json(EMPTY_SEARCH)))
  // A line search without a part asks for similar ones ("Meinten Sie").
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.setViewportSize({ width, height })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await new AutoCorePage(page, order.order_number).navigate(`/workshop/orders/${order.id}`)
  await page
    .locator('[data-workshop-task-row]')
    .filter({ hasText: taskTitle })
    .locator('button[aria-expanded]')
    .first()
    .click()
}
