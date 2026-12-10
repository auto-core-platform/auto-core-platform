import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'order-aut2002'
const BOOKING_ID = 'booking-aut2002'

const costPreview = {
  dailyRateCents: 3900,
  plannedDays: 2,
  actualDays: 3,
  lateDays: 1,
  suggestedCents: 11700,
  fuelOut: 80,
  workshopOrderId: ORDER_ID,
  orderInvoiced: true,
  splitInvoicingEnabled: true,
}

const loanerSummary = {
  id: BOOKING_ID,
  status: 'HANDED_OVER',
  plannedFrom: '2026-12-01T08:00:00.000Z',
  plannedTo: '2026-12-05T18:00:00.000Z',
  loanerVehicleId: 'loaner-1',
  displayName: 'Polo Ersatz',
  vehicleMake: 'VW',
  vehicleModel: 'Polo',
  vehiclePlate: 'W-ERS1UA',
}

function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  return errors
}

async function openOrder(
  page: Page,
  options: { status: string; loaner: Record<string, unknown> | null; returnStatus?: number },
) {
  const state = { returned: false }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => {
    const order = {
      ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0006' }),
      status: options.status,
      loanerBooking: state.returned ? null : options.loaner,
    }
    return route.fulfill(json(order))
  })
  for (const sub of ['estimates', 'mechanic-findings', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/return-cost-preview`), (route) =>
    route.fulfill(json(costPreview)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/return`), (route) => {
    if (options.returnStatus && options.returnStatus >= 400) return route.fulfill(json({ message: 'Rückgabe fehlgeschlagen' }, options.returnStatus))
    state.returned = true
    return route.fulfill(json({ id: BOOKING_ID, status: 'RETURNED', feeOutcome: 'ORDER_INVOICED' }, 201))
  })
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

async function fillReturn(page: Page) {
  await page.getByLabel('Kilometerstand').fill('15100')
  await page.getByLabel('Tankfüllung (%)').fill('20')
}

test.describe('Workshop order with open loaner (AUT-2002)', () => {
  test('invoiced order with handed-over loaner warns and the return is recorded in place', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await openOrder(page, { status: 'INVOICED', loaner: loanerSummary })

    const notice = page.getByTestId('order-open-loaner-notice')
    await expect(notice).toContainText(DE_WORKSHOP.orderHeader.loanerOpenTitle)
    await expect(notice).toContainText('W-ERS1UA')
    await testInfo.attach('order-open-loaner-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await notice.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerOpenReturn }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await fillReturn(page)
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await testInfo.attach('order-open-loaner-return-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTestId('order-open-loaner-notice')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('order-open-loaner-returned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('completed order with reserved loaner shows the notice at 375px with a 44px action target', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { status: 'COMPLETED', loaner: { ...loanerSummary, status: 'RESERVED' } })
    const notice = page.getByTestId('order-open-loaner-notice')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('button')).toHaveCount(0)
    await testInfo.attach('order-open-loaner-reserved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a failed return keeps the dialog and the notice', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { status: 'INVOICED', loaner: loanerSummary, returnStatus: 500 })
    const button = page.getByTestId('order-open-loaner-notice').getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerOpenReturn })
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await button.click()
    await fillReturn(page)
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.locator('[data-sonner-toast][data-type="error"]').first()).toBeVisible()
    await expect(page.getByRole('dialog')).toBeVisible()
    await testInfo.attach('order-open-loaner-return-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('an invoiced order without loaner shows no notice', async ({ page }, testInfo) => {
    await openOrder(page, { status: 'INVOICED', loaner: null })
    await expect(page.getByText('WO-2026-0006').first()).toBeVisible()
    await expect(page.getByTestId('order-open-loaner-notice')).toHaveCount(0)
    await testInfo.attach('order-no-loaner-no-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
