import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-all-ok-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000002481'

type Item = { id: string; label_snapshot: string; passed: boolean | null; notes: string | null }

for (const width of [375, 1280]) {
  test.describe(`AUT-2481: Alle OK at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('sets unset items to OK, keeps Mangel, leaves the check-in open', async ({ page }, testInfo) => {
      const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-2481', status: 'INTAKE' })
      const items: Item[] = Array.from({ length: 8 }, (_, index) => ({
        id: `item-${index + 1}`,
        label_snapshot: `Punkt ${index + 1}`,
        passed: index === 0 ? false : null,
        notes: null,
      }))
      let revision = 1
      const checkIn = () => ({
        id: CHECK_IN_ID,
        workshop_order_id: ORDER_ID,
        status: 'DRAFT',
        revision,
        condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
        damage_markers_json: [],
        items_left: '',
        key_count: 0,
        warning_lights: [],
        odometer: 88000,
        fuel_level: 60,
        inspection_id: 'insp-1',
        content_sha256: null,
        completed_at: null,
        pdf_sha256: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })

      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn()) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/inspection`), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON() as { items: Array<{ id: string; passed?: boolean }> }
          for (const patch of body.items) {
            const item = items.find((candidate) => candidate.id === patch.id)
            if (item && patch.passed !== undefined) item.passed = patch.passed
          }
          revision += 1
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ title: 'Annahme-Check', items }),
        })
      })

      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

      const allOk = page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true })
      await expect(allOk).toBeVisible()
      expect((await allOk.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await allOk.click()

      await expect(allOk).toHaveCount(0)
      expect(items.map((item) => item.passed)).toEqual([false, true, true, true, true, true, true, true])
      await expect(page.getByTestId('check-in-complete')).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
      await testInfo.attach(`check-in-all-ok-keeps-mangel-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}
