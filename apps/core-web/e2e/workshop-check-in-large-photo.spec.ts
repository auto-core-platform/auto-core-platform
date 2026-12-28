import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'ws-check-in-large-photo-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000003902'
const UNREADABLE = deWorkshop.checkIn.media.rejected_one
const WAITING = deWorkshop.checkIn.media.pendingUploads_one.replace('{{count}}', '1')

type UploadMode = 'accept' | 'reject' | 'offline'
type Marker = { note: string; media_ids: string[] }

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })

/** Stateful stand-in for the API: like the real one it refuses marker links to photos it does not have. */
async function mockCheckIn(page: Page, mode: UploadMode) {
  const state = {
    mode,
    revision: 1,
    markers: [] as Marker[],
    itemsLeft: '',
    media: [] as string[],
    uploadedSizes: [] as number[][],
    errors: [] as string[],
    refusedSaves: 0,
    /** While set, an accepted upload is answered only once this resolves: a slow mobile network. */
    uploadGate: undefined as Promise<void> | undefined,
    /** The gate holds only the upload that arrives after this many; unset: every upload. */
    gateAfter: undefined as number | undefined,
    staleUploads: 0,
  }
  // Only this flow's requests: the app shell's own unmocked calls answer 502 in the preview server.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) state.errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes(ORDER_ID)) state.errors.push(`${response.status()} ${response.url()}`)
  })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1'))

  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-PHOTO-1', status: 'INTAKE', odometer: 88000, fuel_level: 60 })
  const record = () => ({
    id: CHECK_IN_ID,
    workshop_order_id: ORDER_ID,
    status: 'DRAFT',
    revision: state.revision,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: state.markers,
    items_left: state.itemsLeft,
    key_count: 0,
    warning_lights: [],
    odometer: 88000,
    fuel_level: 60,
    inspection_id: null,
    content_sha256: null,
    completed_at: null,
    pdf_sha256: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
  const mediaRow = (id: string) => ({
    id,
    purpose: 'CHECK_IN',
    mime_type: 'image/jpeg',
    size_bytes: 1,
    processing_status: 'READY',
    preview_url: 'data:image/gif;base64,R0lGODlhAQABAIAAADNmmQAAACwAAAAAAQABAAACAkQBADs=',
  })
  const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (route) =>
    route.fulfill(json(200, { data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(200, order)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill(json(200, order.vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill(json(200, record()))
      return
    }
    const body = route.request().postDataJSON() as { expected_revision: number; damage_markers: Marker[]; items_left: string }
    if (body.expected_revision !== state.revision) {
      await route.fulfill(json(409, { code: 'CHECK_IN_CONFLICT' }))
      return
    }
    if (body.damage_markers.some((marker) => marker.media_ids.some((id) => !state.media.includes(id)))) {
      state.refusedSaves += 1
      await route.fulfill(json(422, { code: 'CHECK_IN_MEDIA_INVALID' }))
      return
    }
    state.markers = body.damage_markers
    state.itemsLeft = body.items_left
    state.revision += 1
    await route.fulfill(json(200, record()))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') {
      await route.fulfill(json(200, { data: state.media.map(mediaRow) }))
      return
    }
    if (state.mode === 'offline') {
      await route.abort('failed')
      return
    }
    if (state.mode === 'reject') {
      await route.fulfill(json(422, { code: 'CHECK_IN_MEDIA_INVALID' }))
      return
    }
    if (state.gateAfter === undefined || state.media.length === state.gateAfter) await state.uploadGate
    const body = request.postDataBuffer() ?? Buffer.alloc(0)
    // Like the real API: an upload from a stale revision is refused.
    if (Number(/name="expected_revision"\r\n\r\n(\d+)/.exec(body.toString('latin1'))?.[1]) !== state.revision) {
      state.staleUploads += 1
      await route.fulfill(json(409, { code: 'CHECK_IN_CONFLICT' }))
      return
    }
    // JPEG start-of-frame marker: 0xFFC0, length, precision, height, width.
    const frame = body.indexOf(Buffer.from([0xff, 0xc0]))
    state.uploadedSizes.push([body.readUInt16BE(frame + 7), body.readUInt16BE(frame + 5)])
    const id = /name="client_upload_id"\r\n\r\n([^\r]+)/.exec(body.toString('latin1'))?.[1] ?? ''
    state.media.push(id)
    state.revision += 1
    await route.fulfill(json(201, mediaRow(id)))
  })
  return state
}

async function openCheckIn(page: Page, mode: UploadMode) {
  const state = await mockCheckIn(page, mode)
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
  return state
}

/**
 * Taps like a finger. A mouse pointer stays where it clicked: when the toast "Foto in Warteschlange" opens under it, the toast
 * never closes and covers "Weiter".
 */
async function openConditionStep(page: Page) {
  await page.getByTestId('check-in-next').tap()
  await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
}

/** "Schaden hinzufügen" needs an area and a type (AUT-3908). */
async function chooseDamage(page: Page) {
  const { fields, zones, damageTypes } = deWorkshop.checkIn
  for (const [label, option] of [
    [fields.damageZone, zones.FRONT_BUMPER],
    [fields.damageType, damageTypes.SCRATCH],
  ]) {
    await page.getByRole('combobox', { name: label }).tap()
    await page.getByRole('option', { name: option, exact: true }).tap()
  }
}

/** Takes a photo of the given size, the way the camera input hands it over. */
async function takePhoto(page: Page, width: number, height: number) {
  await chooseDamage(page)
  const base64 = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const context = canvas.getContext('2d')!
      context.fillStyle = '#336699'
      context.fillRect(0, 0, w, h)
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
    },
    [width, height] as const,
  )
  await page
    .getByTestId('check-in-camera-input')
    .setInputFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') })
  await expect(page.getByTestId('check-in-add-marker')).toBeEnabled()
}

async function addDamage(page: Page, note: string) {
  await chooseDamage(page)
  await page.getByLabel(deWorkshop.checkIn.fields.damageNote).fill(note)
  await page.getByTestId('check-in-add-marker').tap()
  await expect(page.getByTestId('check-in-damage-marker').last()).toContainText(note)
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('AUT-3902: large phone photos on check-in', () => {
  test('27 MP photo is shrunk, saved with its damage and still there after reload', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'accept')
    await openConditionStep(page)
    await takePhoto(page, 6000, 4500)
    await addDamage(page, 'Kratzer')

    await expect.poll(() => state.markers[0]?.media_ids.length).toBe(1)
    expect(state.uploadedSizes).toEqual([[2048, 1536]])
    await page.reload()
    await openConditionStep(page)

    await expect(page.getByTestId('check-in-damage-marker')).toContainText('Kratzer')
    await expect(page.getByLabel(deWorkshop.checkIn.media.galleryAria).locator('img')).toHaveCount(1)
    expect(state.errors).toEqual([])
    await attach(page, testInfo, 'check-in-photo-27mp-after-reload-de-375')
  })

  test('48 MP photo is accepted and shown in the protocol', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'accept')
    await openConditionStep(page)
    await takePhoto(page, 8064, 6048)
    await addDamage(page, 'Delle')
    await expect.poll(() => state.markers[0]?.media_ids.length).toBe(1)

    await page.getByTestId('check-in-next').tap()

    await expect(page.getByRole('img', { name: deWorkshop.checkIn.review.photoAlt })).toBeVisible()
    expect(state.uploadedSizes).toEqual([[2048, 1536]])
    expect(state.errors).toEqual([])
    await attach(page, testInfo, 'check-in-photo-48mp-protocol-de-375')
  })

  test('rejected photo shows a message, does not block saving and can be removed', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'reject')
    await openConditionStep(page)
    await takePhoto(page, 800, 600)
    await expect(page.getByTestId('check-in-rejected-photos').getByRole('alert')).toHaveText(UNREADABLE)
    await addDamage(page, 'Riss')

    await expect.poll(() => state.markers).toHaveLength(1)
    expect(state.markers[0].media_ids).toEqual([])
    await attach(page, testInfo, 'check-in-photo-rejected-de-375')

    // A second refused photo is still selected for the next damage when both are removed.
    await takePhoto(page, 800, 600)
    await expect(page.getByTestId('check-in-rejected-photos').locator('img')).toHaveCount(2)
    const remove = page.getByRole('button', { name: deWorkshop.checkIn.actions.removeRejectedPhotos })
    expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await remove.click()

    await expect(page.getByTestId('check-in-rejected-photos')).toHaveCount(0)
    await expect(page.getByTestId('check-in-damage-marker')).toContainText('Riss')
    await attach(page, testInfo, 'check-in-photo-rejected-removed-de-375')

    state.mode = 'accept'
    await takePhoto(page, 800, 600)
    await addDamage(page, 'Delle')

    await expect.poll(() => state.markers[1]?.media_ids.length).toBe(1)
    expect(state.markers[1].media_ids).toEqual(state.media)
    expect(state.refusedSaves).toBe(0)
    await attach(page, testInfo, 'check-in-photo-retaken-after-removal-de-375')
  })

  test('damage and fields are saved while a photo still waits, also across reload', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'offline')
    await page.getByLabel(deWorkshop.checkIn.fields.itemsLeft).fill('Kindersitz')
    await openConditionStep(page)
    await takePhoto(page, 800, 600)
    await addDamage(page, 'Beule')

    await expect.poll(() => state.markers).toHaveLength(1)
    expect(state.itemsLeft).toBe('Kindersitz')
    await page.reload()
    await expect(page.getByLabel(deWorkshop.checkIn.fields.itemsLeft)).toHaveValue('Kindersitz')
    await openConditionStep(page)
    await expect(page.getByTestId('check-in-damage-marker')).toContainText('Beule')
    await expect(page.getByText(WAITING)).toBeVisible()
    await attach(page, testInfo, 'check-in-photo-waiting-saved-de-375')

    // Back online: the retry sends the photo and the damage gets its link.
    state.mode = 'accept'
    await page.getByRole('button', { name: deWorkshop.checkIn.actions.retry, exact: true }).click()
    await expect.poll(() => state.markers[0]?.media_ids.length).toBe(1)
    await expect(page.getByText(WAITING)).toHaveCount(0)
  })

  test('damage added during a running upload gets its photo link once the upload ends', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'accept')
    let finishUpload = () => {}
    state.uploadGate = new Promise<void>((resolve) => {
      finishUpload = resolve
    })
    await openConditionStep(page)
    const uploadStarted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/check-in/media'))
    await takePhoto(page, 800, 600)
    await uploadStarted
    await addDamage(page, 'Schramme')
    await page.getByTestId('check-in-next').tap()
    finishUpload()

    await expect.poll(() => state.markers[0]?.media_ids).toEqual(state.media)
    expect(state.media).toHaveLength(1)
    await expect(page.getByRole('img', { name: deWorkshop.checkIn.review.photoAlt })).toBeVisible()
    expect(state.errors).toEqual([])
    await attach(page, testInfo, 'check-in-photo-linked-after-slow-upload-de-375')
  })

  test('WHEN eight gallery pictures are picked at once THEN all arrive one by one and the draft can still change', async ({ page }, testInfo) => {
    const state = await openCheckIn(page, 'accept')
    let finishUpload = () => {}
    state.gateAfter = 3
    state.uploadGate = new Promise<void>((resolve) => {
      finishUpload = resolve
    })
    await openConditionStep(page)
    const base64 = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 600
      canvas.getContext('2d')!.fillRect(0, 0, 400, 600)
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
    })
    const gallery = page.getByTestId('check-in-gallery-input')
    await expect(gallery).not.toHaveAttribute('capture')
    await gallery.setInputFiles(
      Array.from({ length: 8 }, (_, index) => ({
        name: `IMG_000${index + 1}.jpg`,
        mimeType: 'image/jpeg',
        buffer: Buffer.from(base64, 'base64'),
      })),
    )

    const progress = page.getByTestId('check-in-photo-progress')
    await expect(progress).toHaveText(deWorkshop.checkIn.media.progress.replace('{{done}}', '3').replace('{{total}}', '8'))
    // The fourth upload is still running: the damage list is not held back.
    await addDamage(page, 'Kratzer')
    const button = page.getByRole('button', { name: deWorkshop.checkIn.media.gallery })
    await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'check-in-gallery-series-progress-de-375')
    finishUpload()

    await expect.poll(() => state.media.length).toBe(8)
    await expect(progress).toHaveCount(0)
    await expect.poll(() => state.markers).toHaveLength(1)
    await expect(page.getByLabel(deWorkshop.checkIn.media.galleryAria).locator('img')).toHaveCount(8)
    expect(state.staleUploads).toBe(0)
    expect(state.errors).toEqual([])
    await attach(page, testInfo, 'check-in-gallery-series-arrived-de-375')
  })
})
