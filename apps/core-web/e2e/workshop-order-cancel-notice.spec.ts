import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-3784: cancelling an order from an online booking offers to email the cancellation to the address that got the
 * confirmation. The outbox row itself is proven in core-api/test/workshop-order-cancel-notice.e2e-spec.ts.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-cancel-notice'
const ORDER_NUMBER = 'WO-2026-0081'
const EMAIL = 'kundin.mit.langer.adresse@example.com'
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

interface Setup {
  language?: 'de' | 'en'
  viewport?: (typeof VIEWPORTS)[number]
  email?: string | null
  onOrder?: unknown[]
  cancel?: { status: number; body: unknown }
}

async function openDialog(page: Page, { language = 'de', viewport = VIEWPORTS[0], email = EMAIL, onOrder = [], cancel }: Setup = {}) {
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language)
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await mockWorkshopOrderDetail(page, {
    id: ORDER_ID,
    orderNumber: ORDER_NUMBER,
    status: 'SCHEDULED',
    tasks: [],
    cancel,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel-preview`), (route) =>
    route.fulfill({ status: 200, json: { stagedParts: [], customerNotice: email ? { email } : null } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/on-order'), (route) =>
    route.fulfill({ status: 200, json: onOrder }),
  )
  const cancelBodies: unknown[] = []
  // Registered last, so it records the body and hands the answer to the shared cancel mock.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), async (route) => {
    const raw = route.request().postData()
    cancelBodies.push(raw ? JSON.parse(raw) : null)
    await route.fallback()
  })

  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
  await page.getByTestId('order-status-trigger').click()
  await page.getByTestId('order-status-item-workOrder.cancel').click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  const confirm = dialog.getByRole('button', { name: language === 'de' ? 'Stornieren' : 'Cancel order' })
  return { dialog, confirm, cancelBodies }
}

const header = (page: Page) => page.locator('header').filter({ hasText: ORDER_NUMBER })

test.describe('AUT-3784: cancel an order from an online booking', () => {
  for (const viewport of VIEWPORTS) {
    for (const { language, label } of [
      { language: 'de' as const, label: 'Kunde per E-Mail absagen' },
      { language: 'en' as const, label: 'Email cancellation to customer' },
    ]) {
      test(`WHEN the appointment is in the future THEN the address and the preselected offer show (${language} ${viewport.name})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const { dialog, confirm } = await openDialog(page, { language, viewport })

        const box = dialog.getByRole('checkbox', { name: new RegExp(label) })
        await expect(box).toBeChecked()
        await expect(dialog).toContainText(EMAIL)
        await expect(confirm).toBeEnabled()
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        expect(fits, 'dialog overflows viewport').toBe(true)
        await testInfo.attach(`aut3784-cancel-notice-offer-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }
  }

  test('WHEN confirmed with a message and clicked twice THEN one request asks for the mail', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { dialog, confirm, cancelBodies } = await openDialog(page)

    await dialog.getByRole('textbox', { name: 'Nachricht (optional)' }).fill('Unsere Hebebühne ist defekt.')
    await confirm.dblclick()

    await expect(header(page)).toContainText('Storniert')
    await expect(page.getByText('Auftrag storniert, Absage wird gesendet')).toBeVisible()
    expect(cancelBodies).toEqual([{ notifyCustomer: true, customerMessage: 'Unsere Hebebühne ist defekt.' }])
    await testInfo.attach('aut3784-cancel-notice-sent-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the advisor unticks the box THEN no mail is requested', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { dialog, confirm, cancelBodies } = await openDialog(page)

    await dialog.getByRole('checkbox').click()
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await testInfo.attach('aut3784-cancel-notice-unticked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()

    await expect(header(page)).toContainText('Storniert')
    expect(cancelBodies).toEqual([null])
    expect(errors).toEqual([])
  })

  test('WHEN nothing can be offered (past appointment or no online request) THEN the dialog has no offer', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { dialog, confirm, cancelBodies } = await openDialog(page, { email: null })

    await expect(confirm).toBeEnabled()
    await expect(dialog.getByTestId('cancel-order-customer-notice')).toHaveCount(0)
    await testInfo.attach('aut3784-cancel-notice-none-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()

    await expect(header(page)).toContainText('Storniert')
    expect(cancelBodies).toEqual([null])
    expect(errors).toEqual([])
  })

  test('WHEN the server cannot write the mail THEN the reason shows and the order stays', async ({ page }, testInfo) => {
    const { confirm } = await openDialog(page, {
      cancel: {
        status: 422,
        body: { code: 'WORKSHOP_CANCEL_NOTICE_UNAVAILABLE', message: 'The customer cannot be emailed.' },
      },
    })

    await confirm.click()

    await expect(page.getByText('Die Absage-Mail kann nicht erstellt werden.', { exact: false })).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await expect(header(page)).not.toContainText('Storniert')
    await testInfo.attach('aut3784-cancel-notice-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-4593: cancel an order with a part on order', () => {
  test('WHEN a part is on order with the supplier THEN the dialog lists it and takes the wish', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const wishes: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/wishes'), (route) => {
      wishes.push(route.request().postDataJSON())
      return route.fulfill({ status: 200, json: [] })
    })
    const { dialog, confirm } = await openDialog(page, {
      viewport: VIEWPORTS[1],
      email: null,
      onOrder: [
        {
          purchaseOrderItemId: 'item-1',
          lineId: 'line-1',
          partLabel: 'KU-1 · Kupplungssatz',
          supplierName: 'Kupplung Großhandel GmbH',
          state: 'ORDERED',
          expectedDate: '2026-03-05',
          quantity: '1',
          unit: 'PCS',
        },
      ],
    })

    await expect(dialog).toContainText('Kupplung Großhandel GmbH')
    await dialog.getByRole('radio', { name: 'Teil bitte abbestellen' }).click()
    await expect.poll(() => wishes).toEqual([{ purchaseOrderItemIds: ['item-1'], wish: 'CANCEL' }])
    await expect(confirm).toBeEnabled()
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(fits, 'dialog overflows viewport').toBe(true)
    await testInfo.attach('part-cancel-on-order-notice-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
