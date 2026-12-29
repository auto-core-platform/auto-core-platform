import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-rotate-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000003905'
const LANDSCAPE = { width: 844, height: 390 }
const PORTRAIT = { width: 390, height: 844 }

type Captured = { signaturePng: Buffer | null; errors: string[] }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openCheckIn(page: Page, { withChecklist = false } = {}): Promise<Captured> {
  const captured: Captured = { signaturePng: null, errors: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') captured.errors.push(message.text())
  })
  page.on('pageerror', (error) => captured.errors.push(error.message))
  page.on('requestfailed', (request) => captured.errors.push(`failed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) captured.errors.push(`${response.status()} ${response.url()}`)
  })

  let checkIn = {
    id: CHECK_IN_ID,
    workshop_order_id: ORDER_ID,
    status: 'DRAFT',
    revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [],
    items_left: '',
    key_count: 1,
    warning_lights: [],
    odometer: 88000,
    fuel_level: 60,
    inspection_id: withChecklist ? 'inspection-1' : null,
    content_sha256: null,
    completed_at: null,
    pdf_sha256: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3905', status: 'INTAKE' })
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}${path}`)

  // App shell requests without a backend would otherwise show up as errors of this flow.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/(me\/sites|saved-views|vehicles\/[^/]+\/notices)/), (r) => r.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (r) =>
    r.fulfill(json({ data: [] })),
  )
  await page.route(route(''), (r) => r.fulfill(json(order)))
  await page.route(route('/check-in'), (r) => {
    if (r.request().method() === 'PATCH') {
      const changes = r.request().postDataJSON() as Partial<typeof checkIn>
      checkIn = { ...checkIn, key_count: changes.key_count ?? checkIn.key_count, revision: checkIn.revision + 1 }
    }
    return r.fulfill(json(checkIn))
  })
  await page.route(route('/check-in/addenda'), (r) => r.fulfill(json({ data: [] })))
  await page.route(route('/check-in/media'), (r) => {
    if (r.request().method() !== 'POST') return r.fulfill(json({ data: [] }))
    const body = r.request().postDataBuffer()!
    // A photo keeps the id the client gave it, as on the server.
    if (!body.includes('CHECK_IN_SIGNATURE')) {
      const id = /name="client_upload_id"\r\n\r\n([^\r]+)/.exec(body.toString('latin1'))?.[1]
      return r.fulfill(json({ id, purpose: 'CHECK_IN', preview_url: null, processing_status: 'READY' }))
    }
    captured.signaturePng = body.subarray(body.indexOf('\x89PNG', 0, 'latin1'), body.indexOf('IEND') + 8)
    return r.fulfill(json({ id: 'media-signature', purpose: 'CHECK_IN_SIGNATURE', preview_url: null }))
  })
  const item = { id: 'item-1', label_snapshot: 'Punkt 1', passed: true, notes: null as string | null, is_required: true }
  await page.route(route('/check-in/inspection'), async (r) => {
    if (r.request().method() === 'PATCH') {
      // A slow save: the review step is tapped while it is still running.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      item.notes = 'Delle'
      checkIn = { ...checkIn, revision: checkIn.revision + 1 }
    }
    await r.fulfill(json({ title: 'Annahme-Check', items: [item] }))
  })
  await page.route(route('/check-in/complete'), (r) => r.fulfill(json({ ...checkIn, status: 'COMPLETED' })))

  // The photo queue needs an active site.
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1'))
  await page.setViewportSize(LANDSCAPE)
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
  await page.getByTestId('check-in-next').click()
  await page.getByTestId('check-in-next').click()
  await expect(page.getByTestId('check-in-step-review')).toBeVisible()
  return captured
}

const canvasOf = (page: Page) => page.getByTestId('check-in-signature-canvas')

/** A wave across the whole pad, so anything cut off on the right is measurable. */
async function sign(page: Page) {
  // Centred, or the sticky header covers the top of the pad on the 390px high screen.
  await canvasOf(page).evaluate((canvas) => canvas.scrollIntoView({ block: 'center' }))
  const box = (await canvasOf(page).boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 40)
  await page.mouse.down()
  for (const [part, y] of [[0.25, 120], [0.5, 40], [0.75, 120], [1, 60]]) {
    await page.mouse.move(box.x + (box.width - 24) * part, box.y + y, { steps: 8 })
  }
  await page.mouse.up()
  await expect.poll(async () => (await inkOf(page)).right).toBeGreaterThan(0)
}

/** Bounding box of the ink, in canvas pixels. */
function inkOf(page: Page, png?: Buffer) {
  return page.evaluate(async (base64) => {
    let canvas = document.querySelector<HTMLCanvasElement>('[data-testid="check-in-signature-canvas"]')!
    if (base64) {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
      canvas.getContext('2d')!.drawImage(image, 0, 0)
    }
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let left = canvas.width
    let right = 0
    let top = canvas.height
    let bottom = 0
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] === 0) continue
      const x = ((index - 3) / 4) % canvas.width
      const y = Math.floor((index - 3) / 4 / canvas.width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    return { left, right, top, bottom, width: canvas.width, ratio: (right - left) / (bottom - top) }
  }, png?.toString('base64'))
}

async function rotate(page: Page, viewport: typeof LANDSCAPE, wider: (width: number) => boolean) {
  await page.setViewportSize(viewport)
  await expect.poll(async () => wider((await inkOf(page)).width)).toBe(true)
  await canvasOf(page).scrollIntoViewIfNeeded()
  // One canvas pixel per screen pixel, otherwise the picture on screen and in the file is stretched.
  await expect
    .poll(() => canvasOf(page).evaluate((canvas: HTMLCanvasElement) => canvas.width - Math.floor(canvas.getBoundingClientRect().width)))
    .toBe(0)
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test('AUT-3905: the whole signature survives turning the device both ways and is saved undistorted', async ({ page }, testInfo) => {
  const captured = await openCheckIn(page)
  await page.getByTestId('check-in-signed-by-name').fill('Max Muster')
  await page.getByRole('checkbox', { name: deWorkshop.checkIn.review.signatureAcknowledgementAria }).check()
  await sign(page)
  const drawn = await inkOf(page)
  expect(drawn.right).toBeGreaterThan(drawn.width * 0.9)

  await rotate(page, PORTRAIT, (width) => width < 400)
  const portrait = await inkOf(page)
  expect(portrait.left).toBeGreaterThanOrEqual(0)
  expect(portrait.right).toBeLessThan(portrait.width - 1)
  expect(portrait.ratio / drawn.ratio).toBeCloseTo(1, 1)
  await expect(page.getByTestId('check-in-complete')).toBeEnabled()
  await shot(page, testInfo, 'check-in-signature-rotated-portrait-de-390')

  await rotate(page, LANDSCAPE, (width) => width > 400)
  // The pad may be wider than at first (the sidebar folds), the strokes are where they were drawn.
  expect(await inkOf(page)).toEqual({ ...drawn, width: expect.any(Number) })
  await shot(page, testInfo, 'check-in-signature-rotated-back-de-844')

  await rotate(page, PORTRAIT, (width) => width < 400)
  await page.getByTestId('check-in-complete').click()
  await expect.poll(() => captured.signaturePng).not.toBeNull()
  const saved = await inkOf(page, captured.signaturePng!)
  expect(saved).toEqual(portrait)
  await testInfo.attach('check-in-signature-saved-image', { body: captured.signaturePng!, contentType: 'image/png' })
  expect(captured.errors).toEqual([])
})

test('AUT-3905: the signature is still there after a visit to step 1 and 2', async ({ page }, testInfo) => {
  const captured = await openCheckIn(page)
  await sign(page)
  const drawn = await inkOf(page)

  for (const step of ['vehicle', 'condition'] as const) {
    await page.getByRole('button', { name: deWorkshop.checkIn.steps[step].nav }).click()
    await expect(canvasOf(page)).toHaveCount(0)
    await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav }).click()
    await canvasOf(page).scrollIntoViewIfNeeded()
    await expect.poll(() => inkOf(page)).toEqual(drawn)
    await expect(page.getByTestId('check-in-signature-error')).toHaveCount(0)
  }
  await shot(page, testInfo, 'check-in-signature-kept-after-steps-de-844')
  expect(captured.errors).toEqual([])
})

test('AUT-3905: a changed entry drops the signature and asks for a new one', async ({ page }, testInfo) => {
  const captured = await openCheckIn(page)
  await sign(page)

  await page.getByRole('button', { name: deWorkshop.checkIn.steps.vehicle.nav }).click()
  await page.locator('#check-in-key-count').fill('2')
  await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav }).click()

  await expect(page.getByTestId('check-in-signature-error')).toHaveText(deWorkshop.checkIn.review.errors.signature)
  await expect.poll(async () => (await inkOf(page)).right).toBe(0)
  await page.getByTestId('check-in-signature-error').scrollIntoViewIfNeeded()
  await shot(page, testInfo, 'check-in-signature-dropped-after-change-de-844')
  expect(captured.errors).toEqual([])
})

async function expectSignatureDropped(page: Page) {
  await expect(page.getByTestId('check-in-signature-error')).toHaveText(deWorkshop.checkIn.review.errors.signature)
  await expect.poll(async () => (await inkOf(page)).right).toBe(0)
  await page.getByTestId('check-in-signature-error').scrollIntoViewIfNeeded()
}

test('AUT-3905: a checklist note still being saved drops the signature', async ({ page }, testInfo) => {
  const captured = await openCheckIn(page, { withChecklist: true })
  await sign(page)

  await page.getByRole('button', { name: deWorkshop.checkIn.steps.vehicle.nav }).click()
  await page.getByLabel(deWorkshop.checkIn.inspection.noteFor.replace('{{label}}', 'Punkt 1')).fill('Delle')
  await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav }).click()

  await expectSignatureDropped(page)
  await shot(page, testInfo, 'check-in-signature-dropped-after-checklist-de-844')
  expect(captured.errors).toEqual([])
})

test('AUT-3905: a photo taken after signing drops the signature', async ({ page }, testInfo) => {
  const captured = await openCheckIn(page)
  await sign(page)

  await page.getByRole('button', { name: deWorkshop.checkIn.steps.condition.nav }).click()
  await page.getByTestId('check-in-camera-input').setInputFiles({
    name: 'scratch.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  })
  await expect(page.getByText(deWorkshop.checkIn.media.queued)).toBeVisible()
  await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav }).click()

  await expectSignatureDropped(page)
  await shot(page, testInfo, 'check-in-signature-dropped-after-photo-de-844')
  expect(captured.errors).toEqual([])
})
