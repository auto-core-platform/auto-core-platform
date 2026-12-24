import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { checkoutTask, openAbrechnung } from './utils/checkout-abrechnung'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ids = { orderId: 'wo-aut-4343', orderNumber: 'WO-2026-4343' }
const invoiceId = '43430000-fe13-493b-bb44-632d4fbf8b8b'
const germanRates = { PART: '19.00', LABOR: '19.00', FEE: '19.00' }

function json(status: number, body: unknown) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

async function mockRates(page: Page, answer: () => { status: number; body: unknown }) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/vat-rates`), (route) => {
    const { status, body } = answer()
    return route.fulfill(json(status, body))
  })
}

/** The side requests of the order page that the order itself does not answer. */
async function mockOrderSideRequests(page: Page) {
  const { vehicle } = createMockWorkshopOrder({ id: ids.orderId })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/check-in`), (route) =>
    route.fulfill(json(200, null)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(200, vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/warranty-claims`), (route) =>
    route.fulfill(json(200, { data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/billing-preview`), (route) =>
    route.fulfill(json(200, { shop_supplies: null })),
  )
}

/** One labor line of 50 € net, so 19 % is 9,50 € tax and 59,50 € gross. */
async function openGermanCheckout(page: Page) {
  await mockOrderSideRequests(page)
  return openAbrechnung(page, 'de', [{ id: 'T1', title: 'Bremsen prüfen', status: 'DONE' }], ids)
}

test.describe('Abrechnung: VAT rate of the company country (AUT-4343)', () => {
  test.beforeEach(({ page }) => page.setViewportSize({ width: 375, height: 812 }))

  test('DE 375px: the preview uses the 19 % the API returns', async ({ page }, testInfo) => {
    await mockRates(page, () => ({ status: 200, body: germanRates }))
    await openGermanCheckout(page)

    const main = page.locator('main')
    await expect(main).toContainText(/€\s*9,50/)
    await expect(main).toContainText(/€\s*59,50/)
    await expect(main).not.toContainText(/€\s*60,00/)
    expect(await pageOverflow(page)).toBe(0)
    const vatLine = page.getByText(/€\s*9,50/).last()
    await vatLine.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-4343-checkout-preview-19-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('DE 375px: says that the rate did not load and reloads it', async ({ page }, testInfo) => {
    let available = false
    await mockRates(page, () =>
      available ? { status: 200, body: germanRates } : { status: 500, body: { statusCode: 500, message: 'down' } },
    )
    await openGermanCheckout(page)

    const alert = page.getByRole('alert').filter({ hasText: deWorkshop.checkout.totals.vatRatesError })
    await expect(alert).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('main')).not.toContainText(/€\s*59,50/)
    await expect(page.locator('main')).not.toContainText(/€\s*0,00\s*MwSt|GESAMT\s*€\s*0,00/i)
    await expect(page.getByTestId('checkout-gross').first()).toContainText('—')
    expect(await controlsShorterThan44(alert), 'retry control under 44px').toEqual([])
    expect(await pageOverflow(page)).toBe(0)
    await alert.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4343-checkout-rate-not-loaded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    available = true
    await alert.getByRole('button', { name: deWorkshop.checkout.totals.vatRatesRetry }).click()
    await expect(page.locator('main')).toContainText(/€\s*59,50/)
    await expect(alert).toHaveCount(0)
  })

  test('DE 375px: issuing a draft with a rate the country does not allow says why', async ({ page }, testInfo) => {
    const order = {
      ...createMockWorkshopOrder({
        id: ids.orderId,
        order_number: ids.orderNumber,
        status: 'COMPLETED',
        tasks: [checkoutTask('T1', 'Bremsen prüfen', 'DONE')],
      }),
      invoice: { id: invoiceId },
    }
    const draft = {
      id: invoiceId,
      status: 'DRAFT',
      invoice_number: null,
      draft_number: 'RE-D-4343',
      items: [],
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
      total_net: '50.00',
      total_tax: '10.00',
      total_gross: '60.00',
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}`), (route) =>
      route.fulfill(json(200, order)),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/estimates`), (route) =>
      route.fulfill(json(200, [])),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
      route.fulfill(json(200, draft)),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/issue`), (route) =>
      route.fulfill(
        json(400, {
          statusCode: 400,
          code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
          message: 'The VAT rate of line 1 must be one of 19, 7, 0 percent.',
          line: 1,
          rates: '19, 7, 0',
        }),
      ),
    )
    await mockRates(page, () => ({ status: 200, body: germanRates }))
    await mockOrderSideRequests(page)

    await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${ids.orderId}`)
    await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
    await page.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()

    const message = deErrors.codes.INVOICE_ITEM_TAX_RATE_NOT_ALLOWED.replace('{{line}}', '1').replace('{{rates}}', '19, 7, 0')
    await expect(page.getByText(message).first()).toBeVisible()
    // The dialog covers the message; closing it leaves the draft open with the reason.
    await page.getByRole('alertdialog').getByRole('button', { name: deCommon.actions.cancel }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByText(message).first()).toBeVisible()
    await testInfo.attach('aut-4343-issue-rate-rejected-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
