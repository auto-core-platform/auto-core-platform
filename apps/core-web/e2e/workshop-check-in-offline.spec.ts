import { expect, test } from '@playwright/test'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'ws-check-in-offline-1'
const E2E_SITE_ID = 'e2e-site-1'

test.describe('AUT-558: check-in offline draft', () => {
  test('keeps draft field values across reload while offline', async ({ page }) => {
    await page.addInitScript((siteId) => {
      window.localStorage.setItem('e2e-active-site-id', siteId)
    }, E2E_SITE_ID)
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-OFFLINE-1',
      status: 'INTAKE',
      odometer: 120000,
      fuel_level: 40,
    })

    const checkIn = {
      id: 'check-in-offline-1',
      workshop_order_id: ORDER_ID,
      status: 'DRAFT',
      revision: 2,
      condition_json: {
        schema_version: 1,
        tyre_season: 'UNKNOWN',
        exterior_notes: '',
        interior_notes: '',
      },
      damage_markers_json: [],
      items_left: '',
      key_count: 0,
      warning_lights: [],
      odometer: 120000,
      fuel_level: 40,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(order),
        })
        return
      }
      await route.continue()
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), async (route) => {
      const method = route.request().method()
      if (method === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) })
        return
      }
      if (method === 'PATCH') {
        await route.abort('failed')
        return
      }
      await route.continue()
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        })
      },
    )

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/check-in`)
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()

    const odometer = page.getByRole('spinbutton', { name: deWorkshop.checkIn.fields.odometer })
    await odometer.fill('120500')
    await page.waitForTimeout(500)

    await page.reload()
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    await expect(odometer).toHaveValue('120500')
  })
})

test.describe('AUT-3901: check-in without network', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('moves on offline, names why completing waits, and syncs once without a conflict', async ({ page, context }, testInfo) => {
    await page.addInitScript((siteId) => {
      window.localStorage.setItem('e2e-active-site-id', siteId)
    }, E2E_SITE_ID)
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, status: 'INTAKE', odometer: 120000, fuel_level: 40 })
    // Stands in for the database, with the API's revision check.
    const stored: Record<string, unknown> & { revision: number } = {
      id: 'check-in-offline-2',
      workshop_order_id: ORDER_ID,
      status: 'DRAFT',
      revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [],
      items_left: '',
      key_count: 0,
      warning_lights: [],
      odometer: 120000,
      fuel_level: 40,
      inspection_id: null,
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    const patchStatuses: number[] = []
    let uploads = 0
    const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const conflict = () => json(409, { code: 'CHECK_IN_CONFLICT', message: 'stale' })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill(json(200, order)),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), async (route) => {
      if (route.request().method() !== 'PATCH') return route.fulfill(json(200, stored))
      const { expected_revision, condition, damage_markers, ...rest } = route.request().postDataJSON()
      if (expected_revision !== stored.revision) {
        patchStatuses.push(409)
        return route.fulfill(conflict())
      }
      Object.assign(stored, rest, { revision: stored.revision + 1 })
      if (condition) stored.condition_json = condition
      if (damage_markers) stored.damage_markers_json = damage_markers
      patchStatuses.push(200)
      return route.fulfill(json(200, stored))
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill(json(200, { data: [] }))
      const expected = /name="expected_revision"\r\n\r\n(\d+)/.exec(route.request().postData() ?? '')?.[1]
      if (Number(expected) !== stored.revision) return route.fulfill(conflict())
      stored.revision += 1
      uploads += 1
      return route.fulfill(json(201, { id: 'media-1', purpose: 'CHECK_IN', mime_type: 'image/png', size_bytes: 68 }))
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-check-ins/check-in-offline-2/tyre-measurements'), (route) =>
      route.fulfill(json(200, { data: [] })),
    )

    const errors: string[] = []
    await corePage.navigate(`/workshop/orders/${ORDER_ID}/check-in`)
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    page.on('console', (message) => {
      // Unmocked shell calls have no backend here; check-in requests are judged by their responses below.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
    })
    page.on('response', (response) => {
      if (response.url().includes('/check-in') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })

    await context.setOffline(true)
    await page.getByRole('spinbutton', { name: deWorkshop.checkIn.fields.odometer }).fill('120500')
    await page.getByRole('spinbutton', { name: deWorkshop.checkIn.fields.keyCount }).fill('2')
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-condition')).toBeVisible({ timeout: 1000 })
    await expect(page.getByTestId('check-in-save-indicator')).toHaveText(deWorkshop.checkIn.save.savedLocally)
    await page.getByTestId('check-in-save-indicator').scrollIntoViewIfNeeded()
    await testInfo.attach('check-in-offline-saved-locally-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('check-in-camera-input').setInputFiles({
      name: 'damage.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    })
    await expect(page.getByText('1 Upload ausstehend')).toBeVisible()

    await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav, exact: true }).click()
    await expect(page.getByTestId('check-in-complete')).toBeDisabled()
    const reason = page.getByTestId('check-in-footer-reason')
    await expect(reason).toHaveText(deWorkshop.checkIn.complete.offline)
    await expect(page.getByText(deWorkshop.checkIn.media.queued)).toBeHidden({ timeout: 10_000 })
    await reason.scrollIntoViewIfNeeded()
    await testInfo.attach('check-in-offline-complete-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(patchStatuses).toEqual([])

    await context.setOffline(false)
    await expect.poll(() => [stored.odometer, stored.key_count, uploads]).toEqual([120500, 2, 1])
    await expect(page.getByTestId('check-in-save-indicator')).toHaveText(deWorkshop.checkIn.save.saved)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(patchStatuses).toEqual([200])
    expect(errors).toEqual([])
    await page.getByTestId('check-in-save-indicator').scrollIntoViewIfNeeded()
    await testInfo.attach('check-in-back-online-synced-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

