import { test, expect } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const order = createMockWorkshopOrder({
  id: 'wo-aut-2022',
  order_number: 'WO-2026-2022',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'TASK-2022',
      title: 'Scheibenwischer vorne erneuern',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [
        { id: 'line-free', type: 'PART', catalogItemId: null, itemNo: 'FREI-1', description: 'Dichtung', qty: 1, unitPrice: 5 },
        { id: 'line-stock', type: 'PART', catalogItemId: 'cat-oil', itemNo: 'OIL-1', description: 'Ölfilter', qty: 1, unitPrice: 12 },
      ],
      mechanicNotes: '',
    },
  ],
})

const searchResult = {
  labor: [],
  parts: [
    {
      id: 'cat-bp-1014',
      catalogItemId: 'cat-bp-1014',
      supplierPartNumber: 'BP-1014-ZF',
      oemNumber: null,
      brand: 'ZF',
      description: 'Brake Pads',
      retailPrice: 74,
      quantityOnHand: 14,
    },
  ],
  meta: { laborCount: 0, partCount: 1, limit: 20 },
}

test('WHEN a part is picked from the line search THEN the request carries its stock item and free-text lines are marked (de and en, 375px)', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
  const consoleErrors: string[] = []
  const failedResponses: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && /\/api\/(catalog\/search|workshop\/orders\/[^/]+(\/tasks\/[^/]+\/line-items)?)(\?|$)/.test(response.url())) {
      failedResponses.push(`${response.status()} ${response.url()}`)
    }
  })
  let replaceBody: { items: Array<Record<string, unknown>> } | null = null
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(searchResult) }),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/tasks/TASK-2022/line-items`),
    async (route) => {
      replaceBody = route.request().postDataJSON()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    },
  )

  await page.setViewportSize({ width: 375, height: 812 })

  for (const [lang, copy] of [['de', deWorkshop], ['en', enWorkshop]] as const) {
    await test.step(`${lang}: picked part carries its stock item and free-text line is marked`, async () => {
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key, value),
        [UI_LANGUAGE_STORAGE_KEY, lang],
      )
      replaceBody = null
      await new AutoCorePage(page, order.order_number).navigate(`/workshop/orders/${order.id}`)
      await page.getByText('Scheibenwischer vorne erneuern').first().click()

      await expect(page.getByText(copy.taskLineEditor.freeText)).toHaveCount(1)

      await page.getByRole('combobox', { name: copy.taskLineEditor.searchPlaceholder }).fill('BP-1014')
      await page.getByRole('option', { name: /BP-1014-ZF/ }).click()
      await expect(page.getByRole('button', { name: copy.taskLineEditor.add })).toBeEnabled()
      await page.getByRole('button', { name: copy.taskLineEditor.add }).click()

      await expect.poll(() => replaceBody?.items.at(-1)?.catalogItemId).toBe('cat-bp-1014')
      expect(replaceBody?.items.find((item) => item.itemNo === 'FREI-1')?.catalogItemId).toBeUndefined()
      expect(failedResponses).toEqual([])
      // Unmocked side requests fail with a generic resource error; the flow's own calls are checked above.
      expect(consoleErrors.filter((text) => !text.startsWith('Failed to load resource'))).toEqual([])
      await testInfo.attach(`aut-2022-part-linked-${lang}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
