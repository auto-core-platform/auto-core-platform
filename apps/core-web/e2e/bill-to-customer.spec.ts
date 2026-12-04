import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-638: the payer (Rechnungsempfänger) on the customer and on the workshop order, synthetic data only. */
const ORDER_ID = 'wo-bill-to'
const CUSTOMER_ID = 'cust-bill-to'
const PAYER = { id: 'cust-payer', type: 'COMPANY', company_name: 'Leasing Beispiel GmbH', first_name: 'Lea', last_name: 'Sing' }
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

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

async function useLanguage(page: Page, language: 'de' | 'en') {
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [UI_LANGUAGE_STORAGE_KEY, language] as const,
  )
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
  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: order and estimate show Auftraggeber and Rechnungsempfänger (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, orderWith())

      const billTo = page.getByTestId('order-bill-to')
      await expect(billTo.getByText(deWorkshop.orderParties.billTo)).toBeVisible()
      await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
      const summary = page.getByTestId('order-parties-summary')
      await expect(summary.getByText(deWorkshop.orderParties.orderingCustomer)).toBeVisible()
      await expect(summary.getByText(deWorkshop.orderParties.billTo)).toBeVisible()
      await expect(page.getByTestId('order-parties-ordering')).toHaveText('Max Muster')
      await expect(page.getByTestId('order-parties-bill-to')).toHaveText('Leasing Beispiel GmbH')
      if (viewport.width < 600) {
        expect(await controlsShorterThan44(billTo)).toEqual([])
        await expectNoPageScroll(page)
      }
      await expect(page.getByText(/geladen/i)).toHaveCount(0)
      await attach(page, testInfo, `order-bill-to-shown-de-${viewport.width}`, summary)
      await attach(page, testInfo, `order-bill-to-card-de-${viewport.width}`, billTo)
    })

    test(`${viewport.width}px: order and estimate show both parties in English`, async ({ page }, testInfo) => {
      await useLanguage(page, 'en')
      await page.setViewportSize(viewport)
      await openOrder(page, orderWith())

      const summary = page.getByTestId('order-parties-summary')
      await expect(summary.getByText(enWorkshop.orderParties.orderingCustomer)).toBeVisible()
      await expect(summary.getByText(enWorkshop.orderParties.billTo)).toBeVisible()
      await expect(page.getByTestId('order-bill-to').getByRole('button', { name: enWorkshop.orderParties.change })).toBeVisible()
      await expect(page.getByText(/loading/i)).toHaveCount(0)
      await attach(page, testInfo, `order-bill-to-shown-en-${viewport.width}`, summary)
      await attach(page, testInfo, `order-bill-to-card-en-${viewport.width}`, page.getByTestId('order-bill-to'))
    })
  }

  test('1280px: without a bill-to the order shows no parties block and no picker', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openOrder(page, orderWith({ bill_to_customer_id: null, bill_to_customer: null }))

    await expect(page.getByTestId('order-parties-summary')).toHaveCount(0)
    await expect(page.getByTestId('order-bill-to-value')).toHaveCount(0)
    await expect(page.getByRole('button', { name: deWorkshop.orderParties.set })).toBeVisible()
    await attach(page, testInfo, 'order-no-bill-to-de-1280', page.getByTestId('order-bill-to'))
  })

  test('1280px: an invoiced order shows the bill-to read-only', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openOrder(page, orderWith({ status: 'INVOICED' }))

    await expect(page.getByTestId('order-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
    await expect(page.getByTestId('order-bill-to').getByRole('button')).toHaveCount(0)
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

    await page.getByRole('button', { name: deWorkshop.orderParties.set }).click()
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
    await expect(page.getByTestId('customer-bill-to')).toBeVisible()
  }

  for (const viewport of VIEWPORTS) {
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
      expect(bodies[0]).toEqual({ default_bill_to_customer_id: PAYER.id })
      await expect(page.getByTestId('customer-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
      await attach(page, testInfo, `customer-bill-to-saved-de-${viewport.width}`, field)
    })
  }

  test('1280px: the customer detail shows the stored payer in English', async ({ page }, testInfo) => {
    await useLanguage(page, 'en')
    await page.setViewportSize({ width: 1280, height: 800 })
    await openCustomer(page, { default_bill_to_customer: PAYER, default_bill_to_customer_id: PAYER.id })

    await expect(page.getByTestId('customer-bill-to').getByText(enCustomers.billTo.label)).toBeVisible()
    await expect(page.getByTestId('customer-bill-to-value')).toHaveText('Leasing Beispiel GmbH')
    await attach(page, testInfo, 'customer-bill-to-shown-en-1280', page.getByTestId('customer-bill-to'))
  })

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
