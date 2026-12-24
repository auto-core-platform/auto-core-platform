import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-note-changed'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Like the API: a save needs the current revision, else it answers 409 and changes nothing. */
async function openCheckIn(page: Page) {
  const server = { revision: 1, notes: null as string | null, refusedSaves: 0 }
  const checkIn = () => ({
    id: '53679000-0000-4000-8000-000000000001', workshop_order_id: ORDER_ID, status: 'DRAFT', revision: server.revision,
    condition_json: { schema_version: 1, tyre_season: 'WINTER', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 1, warning_lights: [], odometer: 88000, fuel_level: 60,
    inspection_id: 'inspection-1', content_sha256: null, completed_at: null, pdf_sha256: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  })
  const inspection = () => ({
    id: 'inspection-1', title: 'Annahme-Check',
    items: [{ id: 'horn', label_snapshot: 'Hupe', passed: true, notes: server.notes, is_required: true }],
  })
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}${path}`)
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1'))
  await page.route(/\/api\/(me\/sites|workshop\/resources)/, (r) => r.fulfill(json([])))
  await page.route(/\/api\/(saved-views|vehicles\/[^/]+\/notices|workshop-(check-ins|orders)\/[^/]+\/tyre-measurements)/, (r) =>
    r.fulfill(json({ data: [] })),
  )
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3679', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (r) => r.fulfill(json(order.vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/last-odometer'), (r) =>
    r.fulfill(json({ odometer: null, recordedAt: null, orderNumber: null, source: null })),
  )
  await page.route(route(''), (r) => r.fulfill(json(order)))
  await page.route(route('/check-in'), (r) => r.fulfill(json(checkIn())))
  await page.route(route('/check-in/media'), (r) => r.fulfill(json({ data: [] })))
  await page.route(route('/check-in/inspection'), async (r) => {
    if (r.request().method() === 'PATCH') {
      const body = r.request().postDataJSON() as { expected_revision: number; items: Array<{ notes?: string }> }
      if (body.expected_revision !== server.revision) {
        server.refusedSaves += 1
        return r.fulfill(json({ statusCode: 409, code: 'CHECK_IN_CONFLICT', message: 'Conflict' }, 409))
      }
      server.notes = body.items[0].notes ?? server.notes
      server.revision += 1
    }
    return r.fulfill(json(inspection()))
  })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
  return server
}

test.describe('Check-in checklist: a note that a colleague changes too', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a colleague saved the same note first THEN the own text stays and the new note is shown below it', async ({ page }, testInfo) => {
    const server = await openCheckIn(page)
    const note = page.getByRole('textbox', { name: deWorkshop.checkIn.inspection.noteFor.replace('{{label}}', 'Hupe'), exact: true })
    await note.fill('Klingt leise')
    server.notes = 'Geht erst beim zweiten Drücken'
    server.revision += 1
    await note.press('Tab')

    const changed = page.getByTestId('inspection-note-changed')
    await expect(changed).toHaveText(
      deWorkshop.orderHeader.pickup.changed.replace('{{value}}', 'Geht erst beim zweiten Drücken'),
    )
    await expect(note).toHaveValue('Klingt leise')
    expect(server.refusedSaves).toBe(1)
    expect(server.notes).toBe('Geht erst beim zweiten Drücken')

    // The error toast of the refused save covers part of a phone screen until it closes.
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    // In the middle of the screen: the bars at the top and bottom would cover the line in a full page picture.
    await changed.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await expect(changed).toBeInViewport({ ratio: 1 })
    await testInfo.attach('check-in-note-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
