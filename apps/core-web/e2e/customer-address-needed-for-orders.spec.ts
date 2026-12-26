import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { DE_CUSTOMERS } from './helpers/de-customers'

/**
 * AUT-2711: clearing Straße, PLZ or Ort on the contact card is saved, but the field says "Für Aufträge nötig"
 * and the card shows "Unvollständig". API calls are mocked; the PATCH log proves the empty value was sent.
 */

const CUSTOMER_ID = 'cust-address-needed-001'
const D = DE_CUSTOMERS.detail
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const

async function mockCustomer(page: Page) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Klaus',
      last_name: 'Kombi',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
    }),
    type: 'PRIVATE',
  }
  const patches: Record<string, unknown>[] = []
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      detail = { ...detail, ...body }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
  })
  return patches
}

/** Screenshot of the whole card; sticky and fixed app chrome (top bar, bottom nav, toasts) is hidden so it cannot cover it. */
async function screenshotCard(page: Page) {
  const card = page.getByTestId('customer-contact-card')
  await card.evaluate((cardEl) => {
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const { position } = getComputedStyle(el)
      if ((position === 'fixed' || position === 'sticky') && !cardEl.contains(el) && !el.contains(cardEl)) el.style.visibility = 'hidden'
    }
  })
  await card.scrollIntoViewIfNeeded()
  return card.screenshot()
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer address needed for orders at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('WHEN the Ort is cleared and saved THEN it is saved, the field says "Für Aufträge nötig" and the card shows "Unvollständig"', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page)
      await page.goto(`/customers/${CUSTOMER_ID}`)
      await expect(page.getByTestId('customer-address-incomplete')).toHaveCount(0)

      await page.getByRole('button', { name: 'Wien', exact: true }).click()
      const city = page.getByLabel(D.aria.city)
      await city.fill('')
      await city.press('Enter')

      await expect.poll(() => patches).toEqual([{ address_city: '', expected_values: { address_city: 'Wien' } }])
      await expect(page.getByTestId('address_city-needed-for-orders')).toHaveText(D.neededForOrders)
      await expect(page.getByTestId('customer-address-incomplete')).toHaveText(D.addressIncomplete)
      await expect(page.getByTestId('address_zip-needed-for-orders')).toHaveCount(0)
      await expect(page.getByText(D.updateFailed)).toHaveCount(0)
      await testInfo.attach(`customer-city-cleared-needed-for-orders-de-${viewport.name}`, {
        body: await screenshotCard(page),
        contentType: 'image/png',
      })
    })

    test('a cleared address field never stays without a hint', async ({ page }, testInfo) => {
      await mockCustomer(page)
      await page.goto(`/customers/${CUSTOMER_ID}`)

      for (const [name, aria, field] of [
        ['Hauptstraße 1', D.aria.street, 'address_street'],
        ['1010', D.aria.zip, 'address_zip'],
        ['Wien', D.aria.city, 'address_city'],
      ] as const) {
        await page.getByRole('button', { name, exact: true }).click()
        const input = page.getByLabel(aria)
        await input.fill('')
        await input.press('Enter')
        await expect(page.getByTestId(`${field}-needed-for-orders`)).toHaveText(D.neededForOrders)
      }
      await expect(page.getByText(D.neededForOrders)).toHaveCount(3)
      await expect(page.getByTestId('customer-address-incomplete')).toBeVisible()
      await testInfo.attach(`customer-address-all-cleared-needed-for-orders-de-${viewport.name}`, {
        body: await screenshotCard(page),
        contentType: 'image/png',
      })
    })
  })
}
