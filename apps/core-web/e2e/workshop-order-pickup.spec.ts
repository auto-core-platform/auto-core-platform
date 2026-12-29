import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockBay, createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { openMoreDetails } from './utils/workshop-order-page'
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'

/** AUT-1962: the order shows the promised pickup, the callback number and the approval limit; pickup is editable. */
const ORDER_ID = 'wo-pickup-1962'
const pickup = deWorkshop.orderHeader.pickup

function order(pickupAt: string | null) {
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-1962',
      status: 'INTAKE',
      customer: createMockCustomer({ first_name: 'Anna', last_name: 'Muster' }),
    }),
    pickup_promised_at: pickupAt,
    callback_phone: '+43 660 1234567',
    approval_limit_cents: 20000,
  }
}

test.describe('AUT-1962: order pickup promise', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  async function openOrder(page: Page, initial: string | null) {
    const patches: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        await route.fulfill({ status: 200, json: order((body.pickupPromisedAt as string | null) ?? null) })
        return
      }
      await route.fulfill({ status: 200, json: order(initial) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill({ json: { data: [] } }))
    // The detail page's side panels; empty so the error guard only sees the mocked 409.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/measurements`), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ json: { mechanics: [], bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    return patches
  }

  test('WHEN the order has a pickup promise THEN date, time, callback and limit are shown', async ({ page }, testInfo) => {
    await openOrder(page, '2026-12-10T16:00:00.000Z')
    await expect(page.getByTestId('order-pickup-meta')).toContainText('17:00')
    await expect(page.getByTestId('order-pickup-value')).toContainText('10.12.2026')
    const details = await openMoreDetails(page)
    await expect(details.getByText('+43 660 1234567')).toBeVisible()
    await expect(details.getByText(/200,00/)).toBeVisible()
    await page.getByTestId('order-pickup-value').scrollIntoViewIfNeeded()
    await testInfo.attach('aut1962-order-pickup-shown-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the pickup time is changed THEN the new instant is sent', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const patches = await openOrder(page, '2026-12-10T16:00:00.000Z')
    await page.getByTestId('order-pickup-trigger').click()
    await page.getByLabel(pickup.label).last().fill('2026-12-11T09:30')
    await expect(page.getByTestId('order-pickup-editor')).toBeVisible()
    await testInfo.attach('aut1962-order-pickup-editor-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: pickup.save }).click()
    await expect.poll(() => patches[0]).toMatchObject({ pickupPromisedAt: '2026-12-11T08:30:00.000Z' })
  })

  test('WHEN the pickup time is changed and the history opened THEN it names the person, the new and the old time', async ({ page }, testInfo) => {
    const changes: Array<{ before: string; after: string }> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/history`), (route) =>
      route.fulfill({
        json: {
          data: changes.map(({ before, after }) => ({
            id: 'change-1',
            occurredAt: '2026-12-10T11:26:00.000Z',
            kind: 'CHANGED',
            actorName: 'Lukas Hofer',
            bySystem: false,
            changes: [{ field: 'pickupTime', before, after }],
          })),
        },
      }),
    )
    const errors = trackErrors(page)
    // Every other read of the page; the routes of openOrder rank above these.
    await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-1962')
    const patches = await openOrder(page, '2026-12-10T15:00:00.000Z')
    await page.getByTestId('order-pickup-trigger').click()
    await page.getByLabel(pickup.label).last().fill('2026-12-11T17:00')
    changes.push({ before: '2026-12-10T15:00:00.000Z', after: '2026-12-11T16:00:00.000Z' })
    await page.getByRole('button', { name: pickup.save }).click()
    await expect.poll(() => patches.length).toBe(1)

    const history = page.getByTestId('order-history')
    await history.getByRole('button', { name: deWorkshop.orderHistory.title }).click()
    await expect(history).toContainText('Lukas Hofer')
    await expect(history).toContainText(/Abholung auf 11\.12\.2026, 17:00 gesetzt \(vorher 10\.12\.2026, 16:00\)/)
    await history.scrollIntoViewIfNeeded()
    await testInfo.attach('aut4037-order-history-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN no pickup is set THEN the field says it is open', async ({ page }, testInfo) => {
    await openOrder(page, null)
    await expect(page.getByTestId('order-pickup-value')).toHaveText(deWorkshop.orderPage.facts.none)
    await page.getByTestId('order-pickup-value').scrollIntoViewIfNeeded()
    await testInfo.attach('aut1962-order-pickup-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
