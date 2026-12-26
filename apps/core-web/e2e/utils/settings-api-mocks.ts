import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockListResponse } from './mock-factories'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const list = createMockListResponse([])

/** Allowed VAT rates for new revenue groups (fetched when the add dialog opens). */
export async function mockRevenueGroupTaxRates(page: Page, rates: number[] = [0, 10, 13, 20]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups/tax-rates'), async (route) => {
    await route.fulfill(json({ allowed_tax_rates: rates }))
  })
}

/** Routes every settings page needs to render; shared by the settings e2e specs. */
export async function mockCommonSettingsApi(page: Page) {
  await mockRevenueGroupTaxRates(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    await route.fulfill(json({ lock_date: null, invoice_prefix: 'RE-', next_invoice_number: 1000 }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    await route.fulfill(json([]))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    await route.fulfill(json(list))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
    await route.fulfill(json([]))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
    await route.fulfill(json([]))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), async (route) => {
    await route.fulfill(json(list))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), async (route) => {
    await route.fulfill(json({ timezone: 'Europe/Vienna' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), async (route) => {
    await route.fulfill(json([]))
  })
  // Parts price groups sit below the margin rules (AUT-4354).
  await page.route(/\/api\/parts-(price-groups|groups|price-lists)(\?.*)?$/, async (route) => {
    await route.fulfill(json([]))
  })
}
