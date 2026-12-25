import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { openContactMore } from './utils/open-contact-more'

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page) })

const CUSTOMER_ID = 'cust-tyre-role'

const STORED_TYRE_SET = {
  id: 'tyre-set-1',
  number: 'RS-1',
  customerId: CUSTOMER_ID,
  siteId: 'site-1',
  label: 'Winterreifen Satz 1',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  status: 'IN_STORAGE',
  locationCode: 'L1',
  binLabel: 'A-1',
}

async function openCustomerAs(page: Page, role: 'ACCOUNTING' | 'ADMIN', withoutAddress = false, withTyreSet = false) {
  const tyreRequests: string[] = []
  await ensureDefaultScopeContextHandshake(page)
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/customers/${CUSTOMER_ID}/notes`]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  for (const path of [`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, '/api/finance/receivables/summary']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => {
    tyreRequests.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: withTyreSet ? [STORED_TYRE_SET] : [] }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse(
        withoutAddress ? { id: CUSTOMER_ID, address_street: null, address_zip: null, address_city: null } : { id: CUSTOMER_ID },
      ) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  )
  await page.goto(`/customers/${CUSTOMER_ID}`)
  return tyreRequests
}

test.describe('Customer page tyre card by role (AUT-2233)', () => {
  test('WHEN ACCOUNTING opens a customer THEN no tyre-sets request and no console errors', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const tyreRequests = await openCustomerAs(page, 'ACCOUNTING')
    await expect(page.getByText('john.doe@example.com').first()).toBeVisible()
    await expect(page.getByRole('heading', { name: deInventory.tyreStorage.summary.title })).toHaveCount(0)
    expect(tyreRequests).toEqual([])
    expect(errors).toEqual([])
    // AUT-2826: ACCOUNTING reads the file only, so an empty UID is a dash and no "add" button.
    await expect(page.getByRole('button', { name: /UID hinzufügen/ })).toHaveCount(0)
    // AUT-2827: the payment terms are the one part of the file that ACCOUNTING may edit.
    await openContactMore(page)
    await expect(page.getByRole('button', { name: deCustomers.dialog.paymentTerms.save, exact: true })).toBeVisible()
    await testInfo.attach('customer-tyre-card-accounting-hidden-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN ADMIN opens a customer THEN the tyre card is requested and shown', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const tyreRequests = await openCustomerAs(page, 'ADMIN')
    await expect(page.getByRole('heading', { name: deInventory.tyreStorage.summary.title }).first()).toBeVisible()
    expect(tyreRequests.length).toBeGreaterThan(0)
    expect(errors).toEqual([])
    await testInfo.attach('customer-tyre-card-admin-visible-de', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  for (const width of [375, 1280]) {
    test(`WHEN a customer without address is opened at ${width}px THEN the address prompts precede the tyre heading (AUT-2467)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await openCustomerAs(page, 'ADMIN', true, true)
      await openContactMore(page)
      const heading = page.getByRole('heading', { name: deInventory.tyreStorage.summary.title }).first()
      await expect(heading).toBeVisible()
      const street = page.getByRole('button', { name: /Straße hinzufügen/ }).first()
      await expect(street).toBeVisible()
      const headingBox = await heading.boundingBox()
      const streetBox = await street.boundingBox()
      expect(streetBox!.y).toBeLessThan(headingBox!.y)
      const uid = page.getByRole('button', { name: /UID hinzufügen/ }).first()
      const chip = page.getByRole('link', { name: /Winterreifen Satz 1/ })
      await expect(chip).toBeVisible()
      expect((await uid.boundingBox())!.y).toBeLessThan((await chip.boundingBox())!.y)
      expect(headingBox!.y).toBeLessThan((await chip.boundingBox())!.y)
      await testInfo.attach(`customer-address-before-tyre-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})
