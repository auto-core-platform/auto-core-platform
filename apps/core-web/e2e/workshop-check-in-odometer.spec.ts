import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectPaletteActions } from './utils/palette'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-km-1'

async function open(page: Page, lastOdometer: number | null, { beforeLast = async () => 200, waitForIdle = true }: { beforeLast?: () => Promise<number>; waitForIdle?: boolean } = {}) {
  const saved: Array<number | undefined> = []
  const failures: string[] = []
  // Unmocked shell requests end in "Failed to load resource" (no backend); script errors and the flow's own requests count.
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) failures.push(message.text()) })
  page.on('response', (response) => { if (/\/api\/workshop\/orders\/(ws-check-in-km-1(\/check-in(\/media)?)?|last-odometer)(\?|$)/.test(response.url()) && response.status() >= 400) failures.push(response.url()) })
  let record = {
    id: '51500000-0000-4000-8000-000000003903',
    workshop_order_id: ORDER_ID,
    status: 'DRAFT',
    revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [],
    items_left: '',
    key_count: 0,
    warning_lights: [],
    odometer: 120000,
    fuel_level: 60,
    inspection_id: null,
    content_sha256: null,
    completed_at: null,
    pdf_sha256: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3903', status: 'INTAKE', vehicle_id: 'vehicle-3903' })
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}${path}`)

  await page.route(route(''), (r) => r.fulfill(json(order)))
  await page.route(route('/check-in'), (r) => {
    if (r.request().method() === 'PATCH') {
      const body = r.request().postDataJSON() as { odometer?: number }
      saved.push(body.odometer)
      record = { ...record, revision: record.revision + 1, odometer: body.odometer ?? record.odometer }
    }
    return r.fulfill(json(record))
  })
  await page.route(route('/check-in/media'), (r) => r.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (r) => r.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/last-odometer'), async (r) => {
    const status = await beforeLast()
    await r.fulfill({ ...json({ odometer: lastOdometer, recordedAt: null, orderNumber: null, source: lastOdometer === null ? null : 'VEHICLE' }), status })
  })
  const navigation = new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
  // navigate() waits for an idle network; a held request would run into the app's read timeout first.
  if (waitForIdle) await navigation
  const field = page.locator('#check-in-odometer')
  await expect(field).toHaveValue('120.000', { timeout: 15_000 })
  /** The stored value once every autosave has gone out. */
  const stored = async () => {
    await page.waitForTimeout(1500)
    return record.odometer
  }
  const retype = async (text: string) => {
    await field.fill('')
    await field.pressSequentially(text, { delay: 30 })
  }
  return { field, saved, failures, stored, retype, navigation }
}

for (const width of [375, 1280]) {
  test.describe(`AUT-3903: Kilometerstand in der Fahrzeugannahme at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const [name, text] of [['dot', '125.000'], ['space', '125 000'], ['plain', '125000']]) {
      test(`WHEN "${text}" is typed THEN 125000 is saved`, async ({ page }, testInfo) => {
        const { field, saved, failures, stored, retype } = await open(page, 120000)
        await expect(page.getByTestId('odometer-last-known')).toHaveText(deWorkshop.orderIntake.lastKnownNoDate.replace('{{km}}', '120.000'))
        await retype(text)
        expect(await stored()).toBe(125000)
        expect(saved).not.toContain(125)
        await expect(page.getByTestId('check-in-save-indicator')).toContainText(deWorkshop.checkIn.save.saved)
        expect((await field.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        expect(failures).toEqual([])
        await testInfo.attach(`check-in-km-saved-${name}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }

    test('WHEN the text is invalid THEN the field shows an error and nothing is saved', async ({ page }, testInfo) => {
      const { saved, failures, stored, retype } = await open(page, null)
      await expect(page.getByTestId('odometer-last-known')).toHaveCount(0)
      await retype('12x')
      await expect(page.getByText(deWorkshop.orderIntake.odometerInvalid)).toBeVisible()
      expect(await stored()).toBe(120000)
      expect(saved.filter((value) => value !== undefined && value !== 120000)).toEqual([])
      await expect(page.getByTestId('check-in-save-indicator')).toHaveCount(0)
      await expect(page.getByTestId('check-in-next')).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByTestId('check-in-footer-reason')).toHaveText(deWorkshop.checkIn.odometer.nextBlocked)
      expect(failures).toEqual([])
      await testInfo.attach(`check-in-km-invalid-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN a lower value is typed THEN it is saved only after the confirmation', async ({ page }, testInfo) => {
      const { saved, failures, stored, retype } = await open(page, 150000)
      await expect(page.getByTestId('odometer-last-known')).toContainText('150.000')
      await retype('125.000')
      await expect(page.getByText(deWorkshop.orderIntake.odometerLower)).toBeVisible()
      const confirm = page.getByRole('button', { name: deWorkshop.checkIn.odometer.confirm })
      expect((await confirm.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      expect(await stored()).toBe(120000)
      expect(saved).not.toContain(125000)
      await expect(page.getByTestId('check-in-next')).toHaveAttribute('aria-disabled', 'true')
      await expectPaletteActions(page, [deWorkshop.checkIn.odometer.confirmPalette])
      await testInfo.attach(`check-in-km-lower-unconfirmed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await confirm.click()
      expect(await stored()).toBe(125000)
      await expect(confirm).toHaveCount(0)
      await expect(page.getByTestId('check-in-next')).not.toHaveAttribute('aria-disabled', 'true')
      expect(failures).toEqual([])
      await testInfo.attach(`check-in-km-lower-confirmed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN the last reading arrives after the typing THEN the lower value is still not saved', async ({ page }, testInfo) => {
      let release = () => {}
      const gate = new Promise<void>((resolve) => { release = resolve })
      const { saved, stored, retype, navigation } = await open(page, 150000, { beforeLast: async () => { await gate; return 200 }, waitForIdle: false })
      await retype('125.000')
      expect(await stored()).toBe(120000)
      await expect(page.getByTestId('check-in-next')).toHaveAttribute('aria-disabled', 'true')
      // Still loading, not given up: the value is held, not saved as "unavailable".
      await expect(page.getByTestId('odometer-last-unavailable')).toHaveCount(0)
      release()
      await navigation
      await expect(page.getByRole('button', { name: deWorkshop.checkIn.odometer.confirm })).toBeVisible()
      expect(await stored()).toBe(120000)
      expect(saved).not.toContain(125000)
      await testInfo.attach(`check-in-km-late-last-reading-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('WHEN the last reading cannot be loaded THEN the value is saved and the field says so', async ({ page }, testInfo) => {
      const { stored, retype } = await open(page, null, { beforeLast: async () => 500 })
      await expect(page.getByTestId('odometer-last-unavailable')).toHaveText(deWorkshop.checkIn.odometer.lastUnavailable, { timeout: 15_000 })
      await retype('125.000')
      expect(await stored()).toBe(125000)
      await testInfo.attach(`check-in-km-last-unavailable-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  })
}

test.describe('AUT-3903: lower reading in English', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('shows the English warning and confirmation', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    const { retype } = await open(page, 150000)
    await retype('125000')
    await expect(page.getByText(enWorkshop.orderIntake.odometerLower)).toBeVisible()
    await expect(page.getByRole('button', { name: enWorkshop.checkIn.odometer.confirm })).toBeVisible()
    await testInfo.attach('check-in-km-lower-unconfirmed-en-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
