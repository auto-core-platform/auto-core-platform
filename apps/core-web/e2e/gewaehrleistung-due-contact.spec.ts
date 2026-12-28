import { readFileSync } from 'node:fs'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1765: the warranty-due list shows phone, e-mail and sale number, links the customer and flags missing call consent. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const dueRow = (index: number, phoneContact: 'GRANTED' | 'UNKNOWN' | 'BLOCKED') => ({
  id: `gwl-contact-${index}`,
  sale_number: `V-${2000 + index}`,
  vehicle_id: `veh-${index}`,
  customer_id: `cust-${index}`,
  vehicle: { id: `veh-${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${2000 + index}`, vin: null },
  customer: {
    id: `cust-${index}`,
    first_name: 'Andrea',
    last_name: `Steiner ${index}`,
    company_name: null,
    email: `andrea${index}@example.test`,
    phone: `+43 660 123456${index}`,
  },
  phone_consent_allowed: phoneContact === 'GRANTED',
  phone_contact: phoneContact,
  handed_over_at: '2026-01-10T00:00:00.000Z',
  gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
  presumption_ends_on: '2026-07-10T00:00:00.000Z',
  gewaehrleistung_rule_version: null,
})

const rows = [dueRow(1, 'GRANTED'), dueRow(2, 'UNKNOWN'), dueRow(3, 'BLOCKED')]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function mockChrome(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig contact (AUT-1765)', () => {
  for (const viewport of [
    { width: 375, height: 812 },
  ]) {
    test(`phone, e-mail and customer link per row at ${viewport.width}px`, async ({ page }, testInfo) => {
      await mockChrome(page)
      const errors = trackErrors(page)
      await mockCursorList(page, { path: API, rows })
      const stored: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/follow-ups/call-reasons'), (route) => {
        stored.push(route.request().postDataJSON())
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ reason: 'CUSTOMER_REQUESTED_CALLBACK', recorded_at: new Date().toISOString() }),
        })
      })
      await page.setViewportSize(viewport)
      await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)

      const [first, second] = [rowLocator(page, viewport.width).nth(0), rowLocator(page, viewport.width).nth(1)]
      await expect(first).toBeVisible()

      const phoneLink = first.locator('a[href="tel:+43 660 1234561"]')
      await expect(phoneLink).toBeVisible()
      await expect(first.locator('a[href="mailto:andrea1@example.test"]')).toBeVisible()
      await expect(first.getByTestId('customer-name-link')).toHaveAttribute('href', '/customers/cust-1')
      await expect(first.getByTestId('customer-no-call-badge')).toHaveCount(0)

      // Never asked (grey) and objected (red) look different; neither has a tel link (AUT-3688).
      const third = rowLocator(page, viewport.width).nth(2)
      await expect(second.getByText('+43 660 1234562')).toBeVisible()
      await expect(second.locator('a[href^="tel:"]')).toHaveCount(0)
      await expect(second.getByTestId('customer-no-consent-badge')).toHaveText(deVehicles.pickerlDue.noConsentBadge)
      await expect(second.getByText(deVehicles.pickerlDue.obtainConsentHint)).toBeVisible()
      await expect(third.locator('a[href^="tel:"]')).toHaveCount(0)
      await expect(third.getByTestId('customer-no-call-badge')).toHaveText(deVehicles.customerContact.noCall)

      const chooseReason = second.getByRole('button', { name: deVehicles.callReason.action })
      await expect.poll(async () => Math.round((await chooseReason.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await chooseReason.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: deCommon.actions.save })).toBeDisabled()
      await attach(testInfo, `gewaehrleistung-call-reason-dialog-de-${viewport.width}`, page)
      await dialog.getByRole('combobox', { name: deVehicles.callReason.label }).click()
      await page.getByRole('option', { name: deVehicles.callReason.reasons.CUSTOMER_REQUESTED_CALLBACK }).click()
      await dialog.getByRole('button', { name: deCommon.actions.save }).click()
      await expect(second.locator('a[href="tel:+43 660 1234562"]')).toBeVisible()
      expect(stored).toEqual([{ sale_id: 'gwl-contact-2', reason: 'CUSTOMER_REQUESTED_CALLBACK' }])

      if (viewport.width < 768) {
        const box = await phoneLink.boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        await expectNoPageScroll(page)
      } else {
        await expect(first.getByText('V-2001')).toBeVisible()
      }
      expect(errors).toEqual([])
      await attach(testInfo, `gewaehrleistung-due-contact-de-${viewport.width}`, page)
    })
  }

  test('CSV export has phone, e-mail and sale number', async ({ page }, testInfo) => {
    await mockChrome(page)
    await mockCursorList(page, { path: API, rows })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
    await expect(rowLocator(page, 1280).first()).toBeVisible()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click()
    const download = await downloadPromise
    const content = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '')
    const [header, firstLine] = content.split('\r\n')
    const { phone, email, saleNumber } = deVehicles.gewaehrleistungDue.columns
    for (const column of [phone, email, saleNumber]) expect(header).toContain(column)
    expect(firstLine).toContain('+43 660 1234561')
    expect(firstLine).toContain('andrea1@example.test')
    expect(firstLine).toContain('V-2001')
    await attach(testInfo, 'gewaehrleistung-due-contact-csv-de-1280', page)
  })
})
