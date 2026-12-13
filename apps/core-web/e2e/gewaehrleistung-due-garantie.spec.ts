import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

/** AUT-1784: voluntary dealer guarantee next to the legal warranty dates of the warranty-due list. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const row = (index: number, garantieMonths: number | null, handedOverAt: string | null = '2025-12-20T00:00:00.000Z') => ({
  id: `gwl-gar-${index}`,
  sale_number: `V-${3000 + index}`,
  vehicle_id: `veh-gar-${index}`,
  customer_id: `cust-gar-${index}`,
  vehicle: { id: `veh-gar-${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${3000 + index}`, vin: null },
  customer: { id: `cust-gar-${index}`, first_name: 'Maria', last_name: `Gruber ${index}`, company_name: null },
  handed_over_at: handedOverAt,
  gewaehrleistung_ends_on: '2026-12-20T00:00:00.000Z',
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
  garantie_months: garantieMonths,
})

const LOCALES = [
  { code: 'de', texts: deVehicles.gewaehrleistungDue.columns, until: /Garantie bis .*2026/, none: 'Keine Garantie', months: 'Garantie 6 Monate' },
  { code: 'en', texts: enVehicles.gewaehrleistungDue.columns, until: /Guarantee until .*2026/, none: 'No guarantee', months: 'Guarantee 6 months' },
] as const

/** Answers the shell requests next to the list calls, so error collection sees only the flow. */
async function mockShell(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig Händlergarantie (AUT-1784)', () => {
  for (const { code, texts, until, none, months } of LOCALES) {
    for (const width of [1280, 375]) {
      test(`shows the guarantee end date, months only or none (${code}) at ${width}px`, async ({ page }, testInfo) => {
        await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), code)
        await mockShell(page)
        await mockCursorList(page, { path: API, rows: [row(1, 12), row(2, null), row(3, 6, null)] })
        const errors = trackErrors(page)
        await page.setViewportSize({ width, height: 900 })
        await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

        const guarantee = page.getByText(until).first()
        await guarantee.scrollIntoViewIfNeeded()
        await expect(guarantee).toBeVisible()
        await expect(page.getByText(none).first()).toBeVisible()
        await expect(page.getByText(months).first()).toBeVisible()
        if (width >= 1280) {
          const header = page.getByRole('columnheader', { name: texts.garantie })
          await header.scrollIntoViewIfNeeded()
          await expect(header).toBeVisible()
          await expect(page.getByRole('columnheader', { name: texts.warrantyEnds })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: texts.presumptionEnds })).toBeVisible()
        }
        expect(errors).toEqual([])
        await attach(testInfo, `gewaehrleistung-due-garantie-${code}-${width}`, page)
      })
    }
  }
})
