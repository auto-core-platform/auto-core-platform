import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockListResponse } from './mock-factories'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const list = createMockListResponse([])

/** Routes every settings page needs to render; shared by the settings e2e specs. */
export async function mockCommonSettingsApi(page: Page) {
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
}
