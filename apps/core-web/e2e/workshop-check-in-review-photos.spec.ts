import { expect, test, type Page, type Route } from './fixtures/test'
import { readFile } from 'node:fs/promises'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-3918: the summary before the signature shows the photos and statements of the signed record. */
const ORDER_ID = 'ws-check-in-review-photos'
const review = deWorkshop.checkIn.review
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type Accept = (route: Route) => Promise<void>

async function openCheckIn(page: Page, onUpload: (route: Route, accept: Accept) => unknown) {
  let revision = 1
  const uploaded: Array<Record<string, unknown>> = []
  const checkIn = () => ({
    id: '53918000-0000-4000-8000-000000000001', workshop_order_id: ORDER_ID, status: 'DRAFT', revision,
    condition_json: { schema_version: 1, tyre_season: 'WINTER', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 1, warning_lights: [], odometer: 88000, fuel_level: 60,
    inspection_id: null, content_sha256: null, completed_at: null, pdf_sha256: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  })
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}${path}`)
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1'))
  // The app shell and the tyre section of step 2 ask these; unanswered they would show up as errors.
  await page.route(/\/api\/(me\/sites|workshop\/resources)/, (r) => r.fulfill(json([])))
  await page.route(/\/api\/(saved-views|vehicles\/[^/]+\/notices|workshop-(check-ins|orders)\/[^/]+\/tyre-measurements)/, (r) =>
    r.fulfill(json({ data: [] })),
  )
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3918', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (r) => r.fulfill(json(order.vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/last-odometer'), (r) =>
    r.fulfill(json({ odometer: null, recordedAt: null, orderNumber: null, source: null })),
  )
  await page.route(route(''), (r) => r.fulfill(json(order)))
  await page.route(route('/check-in'), (r) => r.fulfill(json(checkIn())))
  await page.route(route('/check-in/inspection'), (r) => r.fulfill(json({ title: '', items: [] })))
  await page.route(route('/check-in/media'), async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill(json({ data: uploaded }))
    return onUpload(r, accept)
  })
  const accept: Accept = async (r) => {
    const id = /name="client_upload_id"\r?\n\r?\n([^\r\n]+)/.exec(r.request().postData() ?? '')?.[1]
    const media = { id, purpose: 'CHECK_IN', mime_type: 'image/jpeg', size_bytes: 1024, preview_url: null, processing_status: 'READY' }
    uploaded.push(media)
    revision += 1
    await r.fulfill(json(media, 201))
  }
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
}

async function capturePhoto(page: Page) {
  await page.getByTestId('check-in-next').click()
  const fixture = await readFile(new URL('../../../apps/core-api/src/common/media/fixtures/gps-oriented.jpg', import.meta.url))
  await page.getByTestId('check-in-camera-input').setInputFiles({ name: 'check-in.jpg', mimeType: 'image/jpeg', buffer: fixture })
  await expect(page.getByTestId('check-in-photo-unassigned')).toHaveText(deWorkshop.checkIn.media.unassigned)
  // On a phone the upload toast covers the footer and the signature canvas until it closes.
  // It stays as long as the mouse is over it, and the click on "Weiter" left the mouse where the toast opens.
  await page.mouse.move(0, 0)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
}

async function sign(page: Page) {
  await page.getByTestId('check-in-signed-by-name').fill('Anna Muster')
  await page.getByRole('checkbox', { name: review.signatureAcknowledgementAria }).check()
  const canvas = page.getByTestId('check-in-signature-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + 70, { steps: 6 })
  await page.mouse.up()
}

test.describe('AUT-3918: photos and statements before the signature', () => {
  test.use({ viewport: { width: 375, height: 812 } })
  // Signing waits for the upload toast to leave the canvas.
  test.describe.configure({ timeout: 60_000 })

  test('WHEN a photo has no damage THEN step 2 says so and step 3 shows it with "Keine Schäden aufgenommen"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openCheckIn(page, (r, accept) => accept(r))
    await capturePhoto(page)
    await testInfo.attach('aut-3918-photo-unassigned-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    await page.getByTestId('check-in-next').click()
    const step = page.getByTestId('check-in-step-review')
    await expect(step.getByText(review.noDamage)).toBeVisible()
    await expect(step.getByText(deWorkshop.checkIn.tyreSeason.WINTER, { exact: true })).toBeVisible()
    await expect(step.getByRole('list', { name: review.photosAria }).getByRole('img')).toHaveCount(1)
    await expect(step.getByTestId('check-in-review-photo-state')).toHaveCount(0)
    await sign(page)
    await expect(page.getByTestId('check-in-complete')).toBeEnabled()
    expect(errors).toEqual([])
    await testInfo.attach('aut-3918-review-photo-no-damage-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a photo is still uploading THEN completing waits and says why', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openCheckIn(page, () => undefined)
    await capturePhoto(page)
    await page.getByTestId('check-in-next').click()
    await sign(page)

    await expect(page.getByTestId('check-in-review-photo-state')).toHaveText(review.photoState.waiting)
    await expect(page.getByTestId('check-in-complete')).toBeDisabled()
    await expect(page.getByTestId('check-in-footer-reason')).toHaveText(
      deWorkshop.checkIn.complete.photosWaiting_one.replace('{{count}}', '1'),
    )
    expect(errors).toEqual([])
    await testInfo.attach('aut-3918-review-photo-waiting-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN an upload gives up THEN the summary says the photo is missing from the record', async ({ page }, testInfo) => {
    let uploads = 0
    let release = () => {}
    const signed = new Promise<void>((resolve) => {
      release = resolve
    })
    await openCheckIn(page, async (r) => {
      uploads += 1
      // The last of the three tries ends only after the customer has signed.
      if (uploads === 3) await signed
      await r.fulfill(json({ message: 'boom' }, 500))
    })
    await capturePhoto(page)
    await page.getByTestId('check-in-next').click()
    await sign(page)
    await expect(page.getByTestId('check-in-signature-error')).toHaveCount(0)
    await expect.poll(() => uploads, { timeout: 15_000 }).toBe(3)
    release()

    await expect(page.getByTestId('check-in-review-photo-state')).toHaveText(review.photoState.missing, { timeout: 15_000 })
    // The summary says something else than what was signed.
    await expect(page.getByTestId('check-in-signature-error')).toBeVisible()
    await sign(page)
    await expect(page.getByTestId('check-in-complete')).toBeEnabled()
    await testInfo.attach('aut-3918-review-photo-missing-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN the sign-in expired during the upload THEN step 3 says so and offers the retry', async ({ page }, testInfo) => {
    let signedIn = false
    await openCheckIn(page, (r, accept) => (signedIn ? accept(r) : r.fulfill(json({ message: 'Unauthorized' }, 401))))
    await capturePhoto(page)
    await page.getByTestId('check-in-next').click()

    // Before anybody signs: a photo that arrives later would drop the signature.
    const refusal = page.getByTestId('check-in-upload-refusal')
    await expect(refusal).toHaveText(deWorkshop.checkIn.complete.uploadsRefused401)
    const retry = page.getByTestId('check-in-footer-retry-uploads')
    await expect(retry).toBeVisible()
    // In the middle of the screen: in a full page picture the bottom bar would cover the text.
    await refusal.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await expect(refusal).toBeInViewport({ ratio: 1 })
    await testInfo.attach('check-in-uploads-stopped-sign-in-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    signedIn = true
    await retry.click()
    await expect(page.getByTestId('check-in-review-photo-state')).toHaveCount(0)
    await expect(retry).toHaveCount(0)
    await sign(page)
    await expect(page.getByTestId('check-in-complete')).toBeEnabled()
  })

  test('WHEN the photos cannot be loaded THEN the summary says so and completing is blocked', async ({ page }, testInfo) => {
    await openCheckIn(page, () => undefined)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (r) =>
      r.fulfill(json({ message: 'boom' }, 500)),
    )
    await page.reload()
    await page.getByTestId('check-in-next').click()
    await page.getByTestId('check-in-next').click()
    await sign(page)

    await expect(page.getByTestId('check-in-step-review').getByRole('alert')).toContainText(deWorkshop.checkIn.media.loadError)
    await expect(page.getByTestId('check-in-complete')).toBeDisabled()
    await expect(page.getByTestId('check-in-footer-reason')).toHaveText(deWorkshop.checkIn.complete.photosUnavailable)
    await testInfo.attach('aut-3918-review-photos-unavailable-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
