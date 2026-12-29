import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { openContactMore } from './utils/open-contact-more'

/** AUT-638: the payer (Rechnungsempfänger) on the customer and on the workshop order, synthetic data only. */
const ORDER_ID = 'wo-bill-to'
const CUSTOMER_ID = 'cust-bill-to'
const PAYER = { id: 'cust-payer', type: 'COMPANY', company_name: 'Leasing Beispiel GmbH', first_name: 'Lea', last_name: 'Sing' }

/** Scrolls the proof element into view first, so the attachment shows the state under test and not the page top. */
async function attach(page: Page, testInfo: TestInfo, name: string, proof?: Locator) {
  await proof?.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockJson(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

function orderWith(overrides: Record<string, unknown> = {}) {
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0638',
      status: 'INTAKE',
      customer: createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }),
    }),
    customer_id: CUSTOMER_ID,
    bill_to_customer_id: PAYER.id,
    bill_to_customer: PAYER,
    ...overrides,
  }
}

async function openOrder(page: Page, order: Record<string, unknown>) {
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] })
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Bill-to customer on the workshop order (AUT-638)', () => {
  test.use({ hasTouch: true })

  for (const viewport of [{ width: 375, height: 812 }] as const) {
    test(`${viewport.width}px: facts and payer card show Auftraggeber and Rechnungsempfänger (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, orderWith())

      const billTo = page.getByTestId('order-bill-to')
      await expect(billTo.getByText(deWorkshop.orderParties.billTo)).toBeVisible()
      await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
      const card = page.getByTestId('order-payer-card')
      await expect(card.getByText(deWorkshop.orderParties.orderingCustomer)).toBeVisible()
      await expect(card.getByText('Max Muster', { exact: true })).toBeVisible()
      const fact = page.getByTestId('order-fact-bill-to')
      await expect(fact).toContainText('Leasing Beispiel GmbH')
      if (viewport.width < 600) {
        expect(await controlsShorterThan44(card)).toEqual([])
        await expectNoPageScroll(page)
      }
      await expect(page.getByText(/geladen/i)).toHaveCount(0)
      await attach(page, testInfo, `order-bill-to-shown-de-${viewport.width}`, fact)
      await attach(page, testInfo, `order-bill-to-card-de-${viewport.width}`, card)
    })
  }

  test('1280px: an invoiced order shows the bill-to read-only', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openOrder(page, orderWith({ status: 'INVOICED' }))

    await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
    await expect(page.getByTestId('order-payer-card').getByRole('button')).toHaveCount(0)
    await attach(page, testInfo, 'order-bill-to-invoiced-readonly-de-1280', page.getByTestId('order-bill-to'))
  })

  test('375px: changing the bill-to sends billToCustomerId and the picker never offers the ordering customer', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockJson(page, /\/api\/customers(\?.*)?$/, {
      data: [createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }), PAYER],
      meta: { total: 2, page: 1, pageSize: 10, pageCount: 1 },
    })
    const bodies: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(orderWith({ bill_to_customer_id: PAYER.id, bill_to_customer: PAYER })),
      })
    })
    await openOrder(page, orderWith({ bill_to_customer_id: null, bill_to_customer: null }))

    await page.getByRole('button', { name: deWorkshop.orderPage.side.payerChange }).click()
    await page.getByRole('menuitem', { name: deWorkshop.orderParties.set }).click()
    await page.getByRole('combobox', { name: deWorkshop.orderParties.billTo }).click()
    await expect(page.getByRole('option', { name: 'Leasing Beispiel GmbH' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Max Muster' })).toHaveCount(0)
    await attach(page, testInfo, 'order-bill-to-picker-de-375')
    await page.getByRole('option', { name: 'Leasing Beispiel GmbH' }).click()

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ billToCustomerId: PAYER.id })
    await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
    await attach(page, testInfo, 'order-bill-to-saved-de-375', page.getByTestId('order-bill-to'))
  })
})

test.describe('Approval of the payer on the workshop order (AUT-4588)', () => {
  test('375px: an approval by phone is recorded in the dialog', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    let recorded = 0
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/payer-approval`), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      recorded += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orderId: ORDER_ID }) })
    })
    await openOrder(page, orderWith({ approver_kind: 'PAYER' }))

    await page.getByRole('button', { name: deWorkshop.payerApproval.record }).click()
    const dialog = page.getByRole('dialog', { name: deWorkshop.payerApproval.record })
    await dialog.getByLabel(deWorkshop.payerApproval.number).fill('FR-77')
    await dialog.getByLabel(deWorkshop.payerApproval.limit).fill('500,00')
    await dialog.getByLabel(`${deWorkshop.payerApproval.name} *`).fill('Herr Leasing')
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'order-payer-approval-dialog-de-375')
    await dialog.getByRole('button', { name: deWorkshop.payerApproval.save }).click()

    await expect(dialog).toBeHidden()
    expect(recorded).toBe(1)
  })
})

test.describe('Default bill-to customer on the customer (AUT-638)', () => {
  async function openCustomer(page: Page, extra: Record<string, unknown> = {}) {
    await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, [])
    await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })
    await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] })
    await mockJson(page, `/api/customers/${CUSTOMER_ID}`, {
      ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }),
      default_bill_to_customer: null,
      ...extra,
    })
    await mockJson(page, /\/api\/customers(\?.*)?$/, {
      data: [createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }), PAYER],
      meta: { total: 2, page: 1, pageSize: 10, pageCount: 1 },
    })
    await page.goto(`/customers/${CUSTOMER_ID}`)
    await openContactMore(page)
    await expect(page.getByTestId('customer-bill-to')).toBeVisible()
  }

  for (const viewport of [{ width: 375, height: 812 }] as const) {
    test(`${viewport.width}px: the customer detail sets the default bill-to (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const bodies: Array<Record<string, unknown>> = []
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        bodies.push(route.request().postDataJSON() as Record<string, unknown>)
        await mockJson(page, `/api/customers/${CUSTOMER_ID}`, {
          ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }),
          default_bill_to_customer: PAYER,
          default_bill_to_customer_id: PAYER.id,
        })
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: CUSTOMER_ID }) })
      })
      await openCustomer(page)

      const field = page.getByTestId('customer-bill-to')
      await expect(field.getByText(deCustomers.billTo.label)).toBeVisible()
      await expect(page.getByTestId('customer-bill-to-value')).toHaveText(deCustomers.billTo.none)
      if (viewport.width < 600) expect(await controlsShorterThan44(field)).toEqual([])
      await field.getByRole('button', { name: deCustomers.billTo.change }).click()
      await field.getByRole('combobox').click()
      await expect(page.getByRole('option', { name: 'Max Muster' })).toHaveCount(0)
      await attach(page, testInfo, `customer-bill-to-picker-de-${viewport.width}`, field)
      await page.getByRole('option', { name: 'Leasing Beispiel GmbH' }).click()

      await expect.poll(() => bodies.length).toBe(1)
      expect(bodies[0]).toEqual({ default_bill_to_customer_id: PAYER.id, expected_values: { default_bill_to_customer_id: null } })
      await expect(page.getByTestId('customer-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
      await attach(page, testInfo, `customer-bill-to-saved-de-${viewport.width}`, field)
    })
  }

  test('1280px: the API refusal of a chain shows the German error', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 400, code: 'CUSTOMER_BILL_TO_CHAIN', message: 'The bill-to customer already has its own bill-to customer.' }),
      })
    })
    await openCustomer(page)

    const field = page.getByTestId('customer-bill-to')
    await field.getByRole('button', { name: deCustomers.billTo.change }).click()
    await field.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Leasing Beispiel GmbH' }).click()

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrors.codes.CUSTOMER_BILL_TO_CHAIN })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await attach(page, testInfo, 'customer-bill-to-chain-error-de-1280')
  })
})
