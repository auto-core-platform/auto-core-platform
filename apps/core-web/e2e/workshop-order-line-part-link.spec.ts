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

const current = {
  id: 'cat-561b',
  catalogItemId: 'cat-561b',
  supplierPartNumber: '06J-115-561-B',
  oemNumber: null,
  brand: null,
  description: 'Ölfilter',
  retailPrice: 14,
  quantityOnHand: 25,
  binLocation: 'A-01',
}
const oldHit = {
  ...current,
  id: 'cat-403c',
  catalogItemId: 'cat-403c',
  supplierPartNumber: '06J-115-403-C',
  quantityOnHand: 0,
  binLocation: null,
  supersededBy: { catalogItemId: current.id, supplierPartNumber: current.supplierPartNumber, quantityOnHand: 25 },
}
const supersededOrder = createMockWorkshopOrder({
  id: 'wo-aut-4058',
  order_number: 'WO-2026-4058',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'TASK-4058',
      title: 'Ölservice',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [
        { id: 'line-old', type: 'PART', catalogItemId: 'cat-403q', itemNo: '06J-115-403-Q', description: 'Ölfilter', qty: 1, unitPrice: 12, partExecutionStatus: 'PENDING_PICK' },
      ],
      mechanicNotes: '',
    },
  ],
})

test('WHEN an old part number is searched or on a line THEN the successor with its stock is offered and takes the line (375px)', async ({ page }, testInfo) => {
  const consoleErrors: string[] = []
  const failedResponses: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && /\/api\/(catalog\/search|workshop\/orders\/[^/]+(\/part-successors|\/tasks\/[^/]+\/line-items)?)(\?|$)/.test(response.url())) {
      failedResponses.push(`${response.status()} ${response.url()}`)
    }
  })
  let replaceBody: { items: Array<Record<string, unknown>> } | null = null
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const orderPath = `/api/workshop/orders/${supersededOrder.id}`
  await page.route(AutoCorePage.apiRouteMatcher(orderPath), (route) => route.fulfill(json(supersededOrder)))
  await page.route(AutoCorePage.apiRouteMatcher(`${orderPath}/estimates`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`${orderPath}/part-successors`), (route) =>
    route.fulfill(json({ data: [{ catalogItemId: 'cat-403q', successor: current }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) =>
    route.fulfill(json({ labor: [], parts: [current, oldHit], meta: { laborCount: 0, partCount: 2, limit: 20 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${orderPath}/tasks/TASK-4058/line-items`), async (route) => {
    replaceBody = route.request().postDataJSON()
    await route.fulfill(json(supersededOrder))
  })

  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await new AutoCorePage(page, supersededOrder.order_number).navigate(`/workshop/orders/${supersededOrder.id}`)
  await page.getByText('Ölservice').first().click()

  await page.getByRole('combobox', { name: deWorkshop.taskLineEditor.searchPlaceholder }).fill('06J-115-403-C')
  const options = page.getByRole('option')
  await expect(options.nth(0)).toContainText('06J-115-561-B')
  await expect(options.nth(1)).toContainText('Ersetzt durch 06J-115-561-B · Bestand 25')
  await testInfo.attach('aut-4058-search-superseded-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')

  const notice = page.getByTestId('part-successor-line-old')
  await expect(notice).toContainText('Ersetzt durch 06J-115-561-B · Bestand 25 · Fach A-01')
  const replace = notice.getByRole('button')
  await expect.poll(async () => Math.round((await replace.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await replace.click()
  await expect.poll(() => replaceBody?.items.at(0)?.catalogItemId).toBe('cat-561b')
  expect(failedResponses).toEqual([])
  // Unmocked side requests fail with a generic resource error; the flow's own calls are checked above.
  expect(consoleErrors.filter((text) => !text.startsWith('Failed to load resource'))).toEqual([])
})
