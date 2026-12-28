import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { readFile } from 'node:fs/promises'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectPaletteActions } from './utils/palette'

const ORDER_ID = 'ws-check-in-remove-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000003920'
const SERVER_PHOTO_ID = '51500000-0000-4000-8000-000000003921'
const copy = deWorkshop.checkIn
const BUMPER = copy.zones.FRONT_BUMPER

type Marker = { id: string; zone_id: string; type: string; note: string; media_ids: string[] }
type MockOptions = { status?: 'DRAFT' | 'COMPLETED'; markers?: Marker[]; failDelete?: boolean }

const storedMarker: Marker = { id: 'marker-1', zone_id: 'FRONT_BUMPER', type: 'SCRATCH', note: '', media_ids: [] }

async function mockCheckIn(page: Page, options: MockOptions = {}) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1'))
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-3908', status: 'INTAKE', odometer: 1000, fuel_level: 50 })
  const state = {
    deletes: [] as string[],
    record: {
      id: CHECK_IN_ID,
      workshop_order_id: ORDER_ID,
      status: options.status ?? 'DRAFT',
      revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: options.markers ?? ([] as Marker[]),
      items_left: '',
      key_count: 0,
      warning_lights: [] as string[],
      odometer: 1000,
      fuel_level: 50,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    media: [
      { id: SERVER_PHOTO_ID, purpose: 'CHECK_IN', mime_type: 'image/jpeg', size_bytes: 1024, preview_url: null, processing_status: 'READY' },
    ],
  }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const base = `/api/workshop/orders/${ORDER_ID}`

  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(base), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill(json(order.vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/check-in`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { damage_markers?: Marker[] }
      state.record = {
        ...state.record,
        revision: state.record.revision + 1,
        damage_markers_json: body.damage_markers ?? state.record.damage_markers_json,
      }
    }
    await route.fulfill(json(state.record))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/check-in/addenda`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`${base}/check-in/media`), async (route) => {
    // Uploads never get through: the photo stays in the offline queue.
    if (route.request().method() === 'POST') return route.abort('failed')
    await route.fulfill(json({ data: state.media }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/check-in\/media\/[0-9a-f-]+\?expected_revision=\d+$/), async (route) => {
    if (options.failDelete) return route.fulfill(json({ code: 'CHECK_IN_MEDIA_IN_USE', message: 'in use' }, 409))
    const mediaId = new URL(route.request().url()).pathname.split('/').pop() as string
    state.deletes.push(mediaId)
    state.media = state.media.filter((item) => item.id !== mediaId)
    state.record = { ...state.record, revision: state.record.revision + 1 }
    await route.fulfill(json({ revision: state.record.revision }))
  })
  return state
}

async function openConditionStep(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
  await page.getByTestId('check-in-next').click()
  await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
}

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function attach(testInfo: TestInfo, page: Page, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

for (const width of [375, 768]) {
  test.describe(`AUT-3908: remove damages and photos (${width}px)`, () => {
    test.use({ viewport: { width, height: 1024 }, hasTouch: true })

    test('a damage needs area and type, can be edited, removed and restored', async ({ page }, testInfo) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      // Network errors are checked for the check-in requests only.
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
      })
      page.on('response', (response) => {
        if (response.status() >= 400 && response.url().includes('/check-in')) errors.push(`${response.status()} ${response.url()}`)
      })
      const state = await mockCheckIn(page)
      await openConditionStep(page)

      const add = page.getByTestId('check-in-add-marker')
      await expect(add).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(copy.damage.reasonBoth)
      await attach(testInfo, page, `aut-3908-add-blocked-de-${width}`)

      // A tap on the sketch picks the area.
      await page.getByTestId('check-in-vehicle-sketch').getByRole('button', { name: BUMPER, exact: true }).click()
      await expect(page.getByTestId('disabled-reason')).toHaveText(copy.damage.reasonType)
      await chooseOption(page, copy.fields.damageType, copy.damageTypes.SCRATCH)
      await add.click()
      await chooseOption(page, copy.fields.damageZone, copy.zones.REAR_BUMPER)
      await chooseOption(page, copy.fields.damageType, copy.damageTypes.DENT)
      await add.click()
      const markers = page.getByTestId('check-in-damage-marker')
      await expect(markers).toHaveCount(2)

      const removeRear = page.getByRole('button', { name: `${copy.zones.REAR_BUMPER} entfernen` })
      await expect(removeRear).toHaveCSS('min-height', '44px')
      await removeRear.click()
      await expect(markers).toHaveCount(1)
      await expect(page.getByText(copy.damage.removed)).toBeVisible()
      await attach(testInfo, page, `aut-3908-damage-removed-undo-de-${width}`)
      await page.getByRole('button', { name: copy.damage.undo }).click()
      await expect(markers).toHaveCount(2)
      await attach(testInfo, page, `aut-3908-damage-restored-de-${width}`)
      await removeRear.click()

      await page.getByRole('button', { name: `${BUMPER} bearbeiten` }).click()
      await page.getByLabel(copy.fields.damageNote).fill('tief')
      await expect(add).toHaveText(copy.damage.save)
      await add.click()
      await expect(markers).toHaveCount(1)
      await expect(markers).toContainText('tief')
      await attach(testInfo, page, `aut-3908-damage-edited-de-${width}`)

      await expect.poll(() => state.record.damage_markers_json.map((marker) => marker.note)).toEqual(['tief'])
      await page.getByTestId('check-in-next').click()
      const review = page.getByTestId('check-in-step-review')
      await expect(review).toContainText(BUMPER)
      await expect(review).not.toContainText(copy.zones.REAR_BUMPER)
      await attach(testInfo, page, `aut-3908-summary-without-removed-de-${width}`)
      expect(errors).toEqual([])
    })

    test('a sent photo and a queued photo are removed with their x', async ({ page }, testInfo) => {
      const state = await mockCheckIn(page)
      await openConditionStep(page)
      const photos = page.getByTestId('check-in-photo')
      await expect(photos).toHaveCount(1)

      const image = await readFile(new URL('../../../apps/core-api/src/common/media/fixtures/gps-oriented.jpg', import.meta.url))
      await page.getByTestId('check-in-camera-input').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: image })
      await expect(photos).toHaveCount(2)
      // Also after a reload the queued photo is on screen and removable.
      await page.reload()
      await page.getByTestId('check-in-next').click()
      await expect(photos).toHaveCount(2)
      await expectPaletteActions(page, [new RegExp(copy.media.removeAction)])
      await attach(testInfo, page, `aut-3908-photos-with-remove-de-${width}`)

      const removeQueued = page.getByRole('button', { name: 'Foto 2 entfernen' })
      await expect(removeQueued).toHaveCSS('height', '44px')
      await removeQueued.click()
      await expect(photos).toHaveCount(1)
      await expect(page.getByText('1 Upload ausstehend')).toHaveCount(0)
      expect(state.deletes).toEqual([])
      await attach(testInfo, page, `aut-3908-queued-photo-removed-de-${width}`)

      await page.getByRole('button', { name: 'Foto 1 entfernen' }).click()
      await expect(photos).toHaveCount(0)
      expect(state.deletes).toEqual([SERVER_PHOTO_ID])
      await attach(testInfo, page, `aut-3908-photos-empty-de-${width}`)
    })
  })
}

test.describe('AUT-3908: refused and locked removal', () => {
  test.use({ viewport: { width: 375, height: 1024 }, hasTouch: true })

  test('a refused photo delete keeps the photo and says why', async ({ page }, testInfo) => {
    await mockCheckIn(page, { failDelete: true })
    await openConditionStep(page)
    await page.getByRole('button', { name: 'Foto 1 entfernen' }).click()
    await expect(page.getByText(copy.errors.CHECK_IN_MEDIA_IN_USE)).toBeVisible()
    await expect(page.getByTestId('check-in-photo')).toHaveCount(1)
    await testInfo.attach('aut-3908-photo-delete-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('after completion nothing can be removed or edited', async ({ page }, testInfo) => {
    await mockCheckIn(page, { status: 'COMPLETED', markers: [storedMarker] })
    await openConditionStep(page)
    await expect(page.getByTestId('check-in-damage-marker')).toHaveCount(1)
    await expect(page.getByTestId('check-in-photo')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Foto 1 entfernen' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `${BUMPER} entfernen` })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `${BUMPER} bearbeiten` })).toHaveCount(0)
    await attach(testInfo, page, 'aut-3908-completed-locked-de-375')
  })
})
