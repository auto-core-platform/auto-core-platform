import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_CUSTOMERS } from './helpers/de-customers'
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { openContactMore } from './utils/open-contact-more'

/**
 * AUT-2614 (R25): after an action removes or replaces the focused control, focus must land on the
 * follow-up control, the display, or #main-content, never on <body>.
 */

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const onBody = (page: Page) => page.evaluate(() => document.activeElement === document.body)

const INVOICE_ID = '70aa2593-fe13-493b-bb44-632d4fbf8b8b'
const ORDER_ID = 'wo-aut-2614'

async function mockCheckout(page: Page) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-2614', status: 'COMPLETED' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json([])))
  const draft = {
    id: INVOICE_ID,
    status: 'DRAFT',
    invoice_number: null,
    draft_number: 'RE-D-2614',
    items: [],
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/drafts'), (route) => route.fulfill({ ...json(draft), status: 201 }))
  // A slow invoice query: the follow-up button renders late, after the create button is gone.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    await route.fulfill(json(draft))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/issue`), (route) =>
    route.fulfill(json({ ...draft, status: 'ISSUED', invoice_number: 'RE-2026-0011' })),
  )
}

for (const width of [1280, 375]) {
  test.describe(`Focus after actions at ${width}px (AUT-2614 R25)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`creating the invoice draft moves focus to "Rechnung ausstellen"; Escape and confirm never leave it on body (de, ${width})`, async ({ page }, testInfo) => {
      await mockCheckout(page)
      await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${ORDER_ID}`)
      await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()

      const create = page.locator('[data-action-id="workOrder.createDraftInvoice"]')
      await create.focus()
      await create.click()
      const issue = page.locator('[data-action-id="workOrder.issueInvoice"]')
      await expect(issue).toBeVisible()
      await expect(issue).toBeFocused()
      expect(await onBody(page)).toBe(false)
      await testInfo.attach(`aut-2614-draft-created-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Escape: the alert closes and the opener has focus again.
      await issue.click()
      const alert = page.getByRole('alertdialog')
      await expect(alert).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(alert).toBeHidden()
      await expect(issue).toBeFocused()
      await testInfo.attach(`aut-2614-issue-alert-escape-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Confirm: the invoice is issued, focus stays on a live element.
      await issue.click()
      await alert.getByRole('button', { name: deWorkshop.checkoutSummary.issue, exact: true }).click()
      await expect(alert).toBeHidden()
      await expect.poll(() => onBody(page)).toBe(false)
      await testInfo.attach(`aut-2614-issue-alert-confirm-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`a saved inline field gives focus back to its display (de, ${width})`, async ({ page }, testInfo) => {
      const id = 'cust-aut-2614'
      let detail: Record<string, unknown> = createMockCustomerDetailResponse({ id, first_name: 'Max', last_name: 'Muster' })
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${id}/activity`), (route) =>
        route.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${id}`), (route) => {
        if (route.request().method() === 'PATCH') detail = { ...detail, ...(route.request().postDataJSON() as object) }
        return route.fulfill(json(detail))
      })
      await page.goto(`/customers/${id}`)
      await openContactMore(page)
      await page.getByText(DE_CUSTOMERS.salutation.title, { exact: true }).locator('xpath=..').getByRole('button').click()
      const input = page.getByRole('textbox', { name: DE_CUSTOMERS.salutation.aria.title })
      await expect(input).toBeFocused()
      await input.fill('Dr.')
      await input.press('Enter')

      const display = page.getByRole('button', { name: 'Dr.', exact: true })
      await expect(display).toBeVisible()
      await expect(display).toBeFocused()
      expect(await onBody(page)).toBe(false)
      await testInfo.attach(`aut-2614-inline-saved-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`create-and-open moves focus into the new page, not onto body (de, ${width})`, async ({ page }, testInfo) => {
      const newId = 'cust-new'
      for (const [path, body] of [
        ['/api/me/sites', []],
        ['/api/saved-views', []],
        ['/api/labor/price-groups', { data: [] }],
        ['/api/parts-price-groups', []],
        ['/api/customers/capped-count', { count: 0, isCapped: false }],
        [`/api/customers/${newId}`, createMockCustomerDetailResponse({ id: newId, first_name: 'Petra', last_name: 'Pendler' })],
        [`/api/customers/${newId}/notes`, { data: [] }],
        [`/api/customers/${newId}/activity`, { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }],
      ] as const) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
      }
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ ...json(createMockCustomer({ id: newId, first_name: 'Petra', last_name: 'Pendler' })), status: 201 })
          : route.fulfill(json(createMockListResponse([]))),
      )
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer)
      await corePage.navigate('/customers')
      await corePage.createButton.first().click()
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra')
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler')
      await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1')
      await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010')
      await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien')
      await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).press('Enter')

      await expect(page).toHaveURL(/\/customers\/cust-new$/)
      await expect(page.getByRole('heading', { name: 'Petra Pendler' })).toBeVisible()
      await expect.poll(() => onBody(page)).toBe(false)
      expect(await page.evaluate(() => document.getElementById('main-content')?.contains(document.activeElement) ?? false)).toBe(true)
      await testInfo.attach(`aut-2614-create-open-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
