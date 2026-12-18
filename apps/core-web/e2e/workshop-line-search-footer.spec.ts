import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const order = createMockWorkshopOrder({
  id: 'wo-aut-2465',
  order_number: 'WO-2026-2465',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'TASK-2465',
      title: 'Bremsen prüfen',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [],
      mechanicNotes: '',
    },
  ],
})

const emptySearch = { labor: [], parts: [], meta: { laborCount: 0, partCount: 0, limit: 20 } }

async function openEditor(page: Page, width: number, height: number) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySearch) }),
  )
  await page.setViewportSize({ width, height })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await new AutoCorePage(page, order.order_number).navigate(`/workshop/orders/${order.id}`)
  await page.locator('[data-workshop-task-row]').filter({ hasText: 'Bremsen prüfen' }).locator('button[aria-expanded]').first().click()
}

const viewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 375, height: 812 },
] as const

for (const { width, height } of viewports) {
  test(`WHEN the line search is near the bottom and the user types THEN field and suggestions stay above the sticky totals (${width}x${height})`, async ({ page }, testInfo) => {
    await openEditor(page, width, height)
    const search = page.getByPlaceholder(deWorkshop.taskLineEditor.searchPlaceholder)
    // Put the search field at the very bottom of the scroll area, where the footer overlaps it.
    await search.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await search.fill('Brems')

    const option = page.getByRole('option', { name: /Brems/ }).last()
    await expect(option).toBeVisible()
    const totals = page.getByTestId('document-totals')
    await expect(totals).toBeVisible()

    await expect
      .poll(async () => {
        const footer = await totals.boundingBox()
        const list = await page.getByRole('listbox').boundingBox()
        const field = await search.boundingBox()
        if (!footer || !list || !field) return false
        return field.y + field.height <= footer.y + 1 && list.y + list.height <= footer.y + 1
      })
      .toBe(true)
    await expect(option).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`aut-2465-line-search-above-footer-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
