import { test, expect, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson } from './helpers/quick-register'
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2700: "+ Auftrag" on the order list waits for the server; a refused create keeps the dialog and its inputs. */

const oi = deWorkshop.orderIntake
const VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-2700',
  customer: { id: 'cus-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Muster', address_street: 'Weg 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT', block_level: 'NONE' },
}
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

/** The opened order's detail page needs its own reads; the list routes below are registered later and win for the list. */
async function mockDetailPage(page: Page, id: string) {
  await mockWorkshopOrderPage(page, id, 'WO-2026-2700')
  for (const path of ['/api/vehicles/veh-123/notices', '/api/vehicles/veh-123/inspection-records', `/api/workshop/orders/${id}/mechanic-findings`, '/api/finance/settings']) {
    await mockJson(page, path, { data: [] })
  }
  await mockJson(page, '/api/vehicles/veh-123', createMockWorkshopOrder().vehicle)
}

type Answer = (route: Route) => Promise<void>

async function openCreateDialog(page: Page, answer: Answer, listed: unknown[] = []) {
  const posts: string[] = []
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE], customers: [] } })
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await mockEmptyLastOdometer(page)
  const listedOrder = listed[0] as { id: string } | undefined
  if (listedOrder) await mockDetailPage(page, listedOrder.id)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill({ json: { count: posts.length > 0 ? listed.length : 0, isCapped: false } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ json: createMockListResponse(posts.length > 0 && listed.length > 0 ? listed : []) })
    }
    posts.push(route.request().postData() ?? '')
    return answer(route)
  })
  await new AutoCorePage(page, deWorkshop.orders.list.newOrder).navigate('/workshop/orders')
  await page.getByRole('button', { name: deWorkshop.orders.list.newOrder }).first().click()
  const dialog = page.getByRole('dialog', { name: oi.title })
  await dialog.getByLabel(oi.searchLabel, { exact: true }).fill('Skoda')
  await dialog.getByRole('button', { name: /Skoda Octavia/ }).first().click()
  await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
  await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
  return { dialog, posts }
}

const reject = (status: number, body: Record<string, unknown> = {}): Answer => (route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ statusCode: status, ...body }) })

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2700 order create dialog at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN the server answers 400 for the fuel level THEN the dialog stays with all inputs, the field shows the German reason and has the focus, nothing is resent and no placeholder row appears', async ({ page }, testInfo) => {
      const { dialog, posts } = await openCreateDialog(page, reject(400, { message: ['fuelLevel must be an integer number'], error: 'Bad Request' }))
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      await expect(dialog.getByText(oi.errors.fuelLevel)).toBeInViewport()
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).toBeFocused()
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveValue('50')
      await expect(dialog.getByLabel(oi.odometerPlaceholder)).toHaveValue('12000')
      await expect(dialog.getByRole('button', { name: oi.retryCreate })).toHaveCount(0)
      await expect(page).toHaveURL(/\/workshop\/orders$/)
      await expect(page.locator('[data-table-pending-row="true"], [aria-busy="true"][data-table-row="true"]')).toHaveCount(0)
      await expect(page.getByText('Erneut laden')).toHaveCount(0)
      expect(posts).toHaveLength(1)
      await testInfo.attach(`order-create-fuel-400-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    for (const status of [409, 422]) {
      test(`WHEN the server answers ${status} THEN the dialog stays with its inputs, shows the reason in German and offers no retry`, async ({ page }, testInfo) => {
        const { dialog, posts } = await openCreateDialog(page, reject(status))
        await dialog.getByRole('button', { name: oi.createOrder }).click()

        const error = dialog.getByTestId('intake-create-error')
        await expect(error).toBeVisible()
        await expect(error).toBeFocused()
        await expect(error).not.toContainText(/Bad Request|Conflict|Unprocessable|must /)
        await expect(page).toHaveURL(/\/workshop\/orders$/)
        await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveValue('50')
        await expect(dialog.getByRole('button', { name: oi.retryCreate })).toHaveCount(0)
        expect(posts).toHaveLength(1)
        await testInfo.attach(`order-create-${status}-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }

    test('WHEN the answer is pending THEN the button is locked with "Wird angelegt…" under it and Escape keeps the dialog (AUT-4044)', async ({ page }, testInfo) => {
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => { release = resolve })
      const { dialog } = await openCreateDialog(page, async (route) => {
        await held
        await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ statusCode: 400 }) })
      })
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(oi.reason.creating)
      await page.keyboard.press('Escape')
      await expect(dialog.getByRole('button', { name: oi.cancel })).toBeDisabled()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(dialog).toBeVisible()
      await testInfo.attach(`order-create-pending-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      release()
    })

    test('AUT-2497 WHEN the server answers 5xx THEN the dialog offers a retry that sends the create once more and then opens the new order', async ({ page }, testInfo) => {
      let calls = 0
      const order = createMockWorkshopOrder({ id: 'ws-new', order_number: 'WO-2026-2700' })
      const { dialog, posts } = await openCreateDialog(
        page,
        async (route) => {
          calls += 1
          if (calls === 1) return reject(503)(route)
          return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(order) })
        },
        [order],
      )
      await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      const retry = dialog.getByRole('button', { name: oi.retryCreate })
      await expect(retry).toBeVisible()
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveValue('50')
      expect(posts).toHaveLength(1)
      await testInfo.attach(`order-create-5xx-retry-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await retry.click()
      await expect(dialog).toBeHidden()
      expect(posts).toHaveLength(2)
      await expect(page).toHaveURL(/\/workshop\/orders\/ws-new$/)
      await expect(page.getByRole('heading', { name: /WO-2026-2700/ }).first()).toBeVisible()
      await testInfo.attach(`order-create-success-detail-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.goBack()
      await expect(page).toHaveURL(/\/workshop\/orders$/)
      await expect(page.getByText('WO-2026-2700').first()).toBeVisible()
      await expect(page.getByText(deCommon.dataTable.infinite.count_one.replace('{{formatted}}', '1'), { exact: true })).toBeVisible()
      await expect(page.getByText(deCommon.dataTable.refreshList)).toHaveCount(0)
      await testInfo.attach(`order-create-success-listed-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the network drops THEN the dialog stays with its inputs and offers a retry', async ({ page }, testInfo) => {
      const { dialog } = await openCreateDialog(page, (route) => route.abort('connectionfailed'))
      await dialog.getByRole('button', { name: oi.createOrder }).click()

      await expect(dialog.getByRole('button', { name: oi.retryCreate })).toBeVisible()
      await expect(dialog.getByLabel(oi.odometerPlaceholder)).toHaveValue('12000')
      await testInfo.attach(`order-create-network-retry-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
