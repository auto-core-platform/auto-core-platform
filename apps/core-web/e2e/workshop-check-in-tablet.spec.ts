import { test, expect } from './fixtures/test'
import { readFile } from 'node:fs/promises'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCheckInPage } from './utils/check-in-mocks'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { expectPaletteActions } from './utils/palette'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-tablet-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000000557'
const E2E_SITE_ID = 'e2e-site-1'

test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill({ json: createMockWorkshopOrder({ id: ORDER_ID }).vehicle }))
  await page.route(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?(\?.*)?$/, (route) => route.fulfill({ json: { data: [] } }))
  await page.route(/\/api\/workshop\/orders\/[^/]+\/check-in\/addenda$/, (route) => route.fulfill({ json: { data: [] } }))
})

for (const width of [375, 834, 1280]) {
test.describe(`AUT-557: workshop check-in tablet flow (${width}px)`, () => {
  test.use({ viewport: { width, height: width === 375 ? 812 : 1194 }, isMobile: width < 1000, hasTouch: true })

  test('three-screen flow with autosave, upload, and conflict recovery', { tag: ['@golden-workshop'] }, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((siteId) => {
      window.localStorage.setItem('e2e-active-site-id', siteId)
    }, E2E_SITE_ID)

    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-1017',
      status: 'INTAKE',
      odometer: 88000,
      fuel_level: 60,
    })

    let revision = 1
    let checkIn = {
      id: CHECK_IN_ID,
      workshop_order_id: ORDER_ID,
      status: 'DRAFT',
      revision,
      condition_json: {
        schema_version: 1,
        tyre_season: 'UNKNOWN',
        exterior_notes: '',
        interior_notes: '',
      },
      damage_markers_json: [] as unknown[],
      items_left: '',
      key_count: 0,
      warning_lights: [] as string[],
      odometer: 88000,
      fuel_level: 60,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    let patchCount = 0

    // AUT-2437: an empty tyre report keeps the step 2 evidence free of an error card.
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), async (route) => {
      const method = route.request().method()
      if (method === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) })
        return
      }
      if (method === 'POST') {
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(checkIn) })
        return
      }
      if (method === 'PATCH') {
        const body = route.request().postDataJSON() as { expected_revision: number; odometer?: number }
        patchCount += 1
        if (patchCount === 1) {
          revision = 99
          checkIn = {
            ...checkIn,
            revision,
            odometer: 89000,
            updated_at: new Date().toISOString(),
          }
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 'CHECK_IN_CONFLICT',
              message: 'stale',
            }),
          })
          return
        }
        if (body.expected_revision !== revision) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 'CHECK_IN_CONFLICT',
              message: 'stale',
            }),
          })
          return
        }
        revision += 1
        checkIn = {
          ...checkIn,
          revision,
          odometer: body.odometer ?? checkIn.odometer,
          updated_at: new Date().toISOString(),
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) })
        return
      }
      await route.continue()
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/inspection`),
      async (route) => {
        await route.fulfill({ status: 404 })
      },
    )

    let uploadPurpose: string | undefined
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`),
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
          return
        }
        if (route.request().method() === 'POST') {
          const postData = route.request().postData() ?? ''
          const purposeMatch = postData.match(
            /name="purpose"\r?\n\r?\n(CHECK_IN|[^\r\n]+)/,
          )
          uploadPurpose = purposeMatch?.[1]
          const mediaId = 'media-check-in-1'
          revision += 1
          checkIn = { ...checkIn, revision }
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mediaId,
              purpose: 'CHECK_IN',
              mime_type: 'image/jpeg',
              size_bytes: 1024,
              preview_url: null,
              processing_status: 'READY',
            }),
          })
          return
        }
        await route.continue()
      },
    )

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/check-in`)

    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    await page
      .locator('#check-in-odometer')
      .fill('88100')

    await expect(page.getByText(deWorkshop.checkIn.errors.CHECK_IN_CONFLICT)).toBeVisible({
      timeout: 10_000,
    })
    const conflictDialog = page.getByTestId('check-in-conflict-dialog')
    await expect(conflictDialog).toBeVisible({ timeout: 5_000 })
    await page
      .getByRole('button', { name: deWorkshop.checkIn.offline.conflict.keepServer })
      .click()
    // The dialog holds the page until the server version is loaded; fill() would type behind it.
    await expect(conflictDialog).toHaveCount(0)
    await expect(
      page.locator('#check-in-odometer'),
    ).toHaveValue('89.000', { timeout: 5_000 })

    await page
      .locator('#check-in-odometer')
      .fill('89100')
    await expect(page.getByTestId('check-in-save-indicator')).toContainText(
      deWorkshop.checkIn.save.saved,
      { timeout: 5000 },
    )

    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-condition')).toBeVisible()

    const captureButton = page.getByRole('button', { name: deWorkshop.checkIn.media.capture, exact: true })
    await expect(captureButton).toHaveCSS('min-height', '44px')
    // AUT-2437: step 2 has no help sentence, only the actionable controls.
    const conditionStep = page.getByTestId('check-in-step-condition')
    await expect(conditionStep).not.toContainText('Schäden fotografieren')
    await expect(page.getByText('Tippen Sie auf einen Bereich')).toHaveCount(0)
    await expect(captureButton).toBeVisible()
    await conditionStep.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2437-check-in-step2-compact-de-${width}`, {
      body: await conditionStep.screenshot(),
      contentType: 'image/png',
    })

    const fixture = await readFile(
      new URL('../../../apps/core-api/src/common/media/fixtures/gps-oriented.jpg', import.meta.url),
    )
    await page.getByTestId('check-in-camera-input').setInputFiles({
      name: 'check-in.jpg',
      mimeType: 'image/jpeg',
      buffer: fixture,
    })
    await expect(page.getByText(deWorkshop.checkIn.media.queued)).toBeVisible({
      timeout: 5000,
    })
    await expect.poll(() => uploadPurpose, { timeout: 10_000 }).toBe('CHECK_IN')

    // The toast lies over the button on a phone, and it stays for as long as the mouse rests on it.
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-review')).toBeVisible()
    await expect(page.getByTestId('check-in-signature-slot')).toBeVisible()
    // AUT-2438: step 3 shows the confirmation line, never a developer placeholder.
    await expect(page.getByText(deWorkshop.checkIn.review.signatureAcknowledgementLabel)).toBeVisible()
    await expect(page.getByTestId('check-in-step-review')).not.toContainText(/TODO\(|Platzhalter/)
    // AUT-2437: no QES paragraph and no canvas help line; the legal note sits behind the info icon.
    const reviewStep = page.getByTestId('check-in-step-review')
    await expect(reviewStep).not.toContainText('qualifizierte elektronische Signatur')
    await expect(reviewStep).not.toContainText('Bitte mit Finger oder Stift')
    await expect(page.getByTestId('check-in-signature-canvas')).toBeVisible()
    await expect(page.getByTestId('check-in-signed-by-name')).toBeVisible()
    await page.getByTestId('check-in-signature-legal-info').click()
    await expect(page.getByText('qualifizierte elektronische Signatur').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await testInfo.attach(`aut-2437-check-in-step3-compact-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await testInfo.attach(`aut-2438-check-in-step3-confirmation-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const signatureMediaId = 'media-signature-1'
    let failNextComplete = true
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/complete`),
      async (route) => {
        if (failNextComplete) {
          failNextComplete = false
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'boom' }),
          })
          return
        }
        const body = route.request().postDataJSON() as {
          signature_media_id: string
          signed_by_name: string
        }
        expect(body.signature_media_id).toBe(signatureMediaId)
        expect(body.signed_by_name).toBe('Signer Example')
        checkIn = {
          ...checkIn,
          status: 'COMPLETED',
          revision: revision + 1,
          signed_by_name: body.signed_by_name,
          signature_media_id: body.signature_media_id,
          signed_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(checkIn),
        })
      },
    )

    // AUT-2481: missing required entries are marked inline at the field and the disabled button says why.
    await expect(page.getByTestId('check-in-complete')).toBeDisabled()
    await expect(page.getByTestId('check-in-name-error')).toHaveText(deWorkshop.checkIn.review.errors.name)
    await expect(page.getByTestId('check-in-acknowledged-error')).toBeVisible()
    await expect(page.getByTestId('check-in-signature-error')).toHaveText(deWorkshop.checkIn.review.errors.signature)
    await expect(page.getByTestId('check-in-footer-reason')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    await testInfo.attach(`check-in-complete-disabled-reason-de-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByTestId('check-in-signed-by-name').fill('Signer Example')
    await page.getByRole('checkbox', { name: deWorkshop.checkIn.review.signatureAcknowledgementAria }).check()

    await page.getByTestId('check-in-signature-canvas').scrollIntoViewIfNeeded()
    const canvasBox = await page.getByTestId('check-in-signature-canvas').boundingBox()
    await page.mouse.move(canvasBox!.x + 30, canvasBox!.y + 40)
    await page.mouse.down()
    await page.mouse.move(canvasBox!.x + 140, canvasBox!.y + 90, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByTestId('check-in-signature-error')).toHaveCount(0)
    await expect(page.getByTestId('check-in-complete')).toBeEnabled()
    await expect(page.getByTestId('check-in-footer-reason')).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    // AUT-2724: the exit is a real link and "complete" is one registry action, also offered in Strg+K.
    await expect(page.locator('#main-content').getByRole('link', { name: deWorkshop.checkIn.actions.exit })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}`)
    await expectPaletteActions(page, [deWorkshop.checkIn.complete.paletteAction], async () => {
      await testInfo.attach(`registry-parity-check-in-review-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    await testInfo.attach(`check-in-complete-enabled-de-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`),
      async (route) => {
        if (route.request().method() === 'POST') {
          const postData = route.request().postData() ?? ''
          const purposeMatch = postData.match(
            /name="purpose"\r?\n\r?\n(CHECK_IN_SIGNATURE|CHECK_IN)/,
          )
          uploadPurpose = purposeMatch?.[1]
          revision += 1
          checkIn = { ...checkIn, revision }
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: signatureMediaId,
              purpose: 'CHECK_IN_SIGNATURE',
              mime_type: 'image/png',
              size_bytes: 2048,
              preview_url: null,
              processing_status: 'READY',
            }),
          })
          return
        }
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                {
                  id: 'media-check-in-1',
                  purpose: 'CHECK_IN',
                  mime_type: 'image/jpeg',
                  size_bytes: 1024,
                  preview_url: null,
                  processing_status: 'READY',
                },
              ],
            }),
          })
          return
        }
        await route.continue()
      },
    )

    const failedComplete = page.waitForResponse(
      (response) => response.url().includes('/check-in/complete') && response.status() === 500,
    )
    await page.getByTestId('check-in-complete').click()
    await failedComplete
    const errorToast = page.locator('[data-sonner-toast][data-mounted="true"]', {
      hasText: deWorkshop.checkIn.errors.generic,
    })
    await expect(errorToast).toBeVisible()
    await expect(errorToast).toHaveCSS('opacity', '1')
    await expect(page.getByTestId('check-in-complete')).toBeEnabled()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
    await testInfo.attach('check-in-finish-failed-stays-de-834', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    // The error toast overlaps the button; trigger the retry directly.
    await page.getByTestId('check-in-complete').dispatchEvent('click')
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`), { timeout: 10_000 })
    expect(uploadPurpose).toBe('CHECK_IN_SIGNATURE')

    await expect(page.getByTestId('workshop-order-finish')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('workshop-order-check-in-link')).toHaveCount(0)
    await testInfo.attach('check-in-finished-order-next-step-de-834', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
}

test.describe('AUT-2438: workshop check-in step 3 in English at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('shows the English confirmation line without placeholder text', async ({ page }, testInfo) => {
    await page.addInitScript((siteId) => {
      window.localStorage.setItem('e2e-active-site-id', siteId)
      window.localStorage.setItem('acp:ui-language', 'en')
    }, E2E_SITE_ID)

    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-1017',
      status: 'INTAKE',
      odometer: 88000,
      fuel_level: 60,
    })
    const checkIn = {
      id: CHECK_IN_ID,
      workshop_order_id: ORDER_ID,
      status: 'DRAFT',
      revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [] as unknown[],
      items_left: '',
      key_count: 0,
      warning_lights: [] as string[],
      odometer: 88000,
      fuel_level: 60,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/inspection`), (route) =>
      route.fulfill({ status: 404 }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )

    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
    await page.getByTestId('check-in-next').click()

    const review = page.getByTestId('check-in-step-review')
    await expect(review).toBeVisible()
    const label = review.getByText(enWorkshop.checkIn.review.signatureAcknowledgementLabel)
    await expect(label).toBeVisible()
    await expect(review).not.toContainText(/TODO\(|Placeholder|Platzhalter/i)
    await expect(
      page.getByRole('checkbox', { name: enWorkshop.checkIn.review.signatureAcknowledgementAria, exact: true }),
    ).toBeVisible()
    await label.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2438-check-in-step3-confirmation-en-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

// AUT-2724: both "send again" buttons of the check-in are registry actions, also offered in Strg+K.
const RETRY_ORDER_ID = 'ws-check-in-retry-1'
const RETRY_CHECK_IN_ID = '51500000-0000-4000-8000-000000000724'

function retryCheckIn() {
  return {
    id: RETRY_CHECK_IN_ID,
    workshop_order_id: RETRY_ORDER_ID,
    status: 'DRAFT',
    revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [] as unknown[],
    items_left: '',
    key_count: 0,
    warning_lights: [] as string[],
    odometer: 88000,
    fuel_level: 60,
    inspection_id: null,
    content_sha256: null,
    completed_at: null,
    pdf_sha256: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  }
}

async function mockRetryBase(page: import('@playwright/test').Page) {
  await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), E2E_SITE_ID)
  const order = createMockWorkshopOrder({ id: RETRY_ORDER_ID, order_number: 'WO-2026-1024', status: 'INTAKE', odometer: 88000, fuel_level: 60 })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/workshop-(orders|check-ins)\/[^/]+\/tyre-measurements(\/media)?$/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}/check-in/inspection`), (route) =>
    route.fulfill({ status: 404 }),
  )
}

for (const width of [375, 1280]) {
  test.describe(`AUT-2724: check-in retries are registry actions (${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 1194 }, isMobile: width < 1000, hasTouch: true })

    test('WHEN creating the check-in fails THEN "Erneut versuchen" is in Strg+K and creates it again', async ({ page }, testInfo) => {
      await mockRetryBase(page)
      let created = false
      let posts = 0
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}/check-in/media`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}/check-in`), async (route) => {
        const method = route.request().method()
        if (method === 'GET') {
          if (created) await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(retryCheckIn()) })
          else await route.fulfill({ status: 200, contentType: 'application/json', body: '' })
          return
        }
        if (method === 'POST') {
          posts += 1
          if (posts === 1) {
            await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
            return
          }
          created = true
          await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(retryCheckIn()) })
          return
        }
        await route.continue()
      })

      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${RETRY_ORDER_ID}/check-in`)
      const errorBox = page.getByTestId('check-in-create-error')
      await expect(errorBox).toBeVisible({ timeout: 15_000 })
      await expect(errorBox.getByRole('button', { name: deWorkshop.checkIn.actions.retry })).toBeVisible()
      await expectPaletteActions(page, [deWorkshop.checkIn.actions.retryCreatePalette], async () => {
        await testInfo.attach(`registry-parity-check-in-retry-create-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        await page.getByRole('option', { name: deWorkshop.checkIn.actions.retryCreatePalette, exact: true }).click()
      })
      await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible({ timeout: 15_000 })
      expect(posts).toBe(2)
    })

    test('WHEN a photo upload is pending THEN "Foto-Upload erneut versuchen" is in Strg+K and sends the queue again', async ({ page }, testInfo) => {
      await mockRetryBase(page)
      let uploadAllowed = false
      let uploads = 0
      let failedUploads = 0
      let acceptUpload = () => {}
      const uploadAccepted = new Promise<void>((resolve) => {
        acceptUpload = resolve
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}/check-in`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(retryCheckIn()) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${RETRY_ORDER_ID}/check-in/media`), async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
          return
        }
        if (!uploadAllowed) {
          failedUploads += 1
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
          return
        }
        await uploadAccepted
        uploads += 1
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'media-retry-1', purpose: 'CHECK_IN', mime_type: 'image/jpeg', size_bytes: 1024, preview_url: null, processing_status: 'READY' }),
        })
      })

      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${RETRY_ORDER_ID}/check-in`)
      await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
      await page.getByTestId('check-in-next').click()
      await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
      const fixture = await readFile(new URL('../../../apps/core-api/src/common/media/fixtures/gps-oriented.jpg', import.meta.url))
      await page.getByTestId('check-in-camera-input').setInputFiles({ name: 'check-in.jpg', mimeType: 'image/jpeg', buffer: fixture })
      const retry = page.getByTestId('check-in-step-condition').getByRole('button', { name: deWorkshop.checkIn.actions.retry })
      // The queue retries twice by itself (after 1 s and 4 s). Until then an automatic upload can take the entry away before the click.
      await expect.poll(() => failedUploads, { timeout: 15_000 }).toBeGreaterThanOrEqual(3)
      await expect(retry).toBeVisible({ timeout: 15_000 })
      await expectPaletteActions(page, [deWorkshop.checkIn.actions.retryUploadsPalette], async () => {
        await testInfo.attach(`registry-parity-check-in-retry-uploads-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        uploadAllowed = true
        await page.getByRole('option', { name: deWorkshop.checkIn.actions.retryUploadsPalette, exact: true }).click()
        // Not before the click: the queue can also send by itself, and an accepted photo takes the action away.
        acceptUpload()
      })
      await expect.poll(() => uploads, { timeout: 15_000 }).toBeGreaterThan(0)
      await expect(retry).toHaveCount(0, { timeout: 15_000 })
    })
  })
}

// AUT-4909: at drop-off the customer signs the condition and then the repair order, on the same device.
test.describe('AUT-4909: condition and repair order signed one after the other (375px)', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test('WHEN the condition is signed THEN the repair order is signed next', async ({ page }, testInfo) => {
    await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), E2E_SITE_ID)
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4909', status: 'INTAKE', odometer: 88000, fuel_level: 60 })
    await mockCheckInPage(page, order, order.vehicle)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/media`), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: { id: 'media-signature-1', purpose: 'CHECK_IN_SIGNATURE' } })
        : route.fulfill({ json: { data: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in/complete`), (route) =>
      route.fulfill({
        json: {
          id: CHECK_IN_ID, workshop_order_id: ORDER_ID, status: 'COMPLETED', revision: 3, odometer: 88000, fuel_level: 60,
          condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
          damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [], completed_at: new Date().toISOString(),
        },
      }),
    )
    let signed: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/repair-orders`), (route) =>
      route.fulfill({
        json: {
          requirement: 'REMIND',
          isInternal: false,
          needed: !signed,
          blocksWorkStart: false,
          signed: Boolean(signed),
          approvedEstimate: false,
          waiver: null,
          documents: [],
          unsignedTaskIds: [],
          draft: {
            contentSha256: 'a'.repeat(64),
            customer: { name: 'Alex Muster', address_street: 'Testweg 1', address_zip: '1010', address_city: 'Wien', phone: null, email: null, preferred_language: 'de' },
            payer: null,
            vehicle: { make: 'VW', model: 'Golf', plate: 'W-TEST 1', vin: 'VINSYNTH000000001', mileage: 88000 },
            reportedIssue: 'Geräusch vorne links',
            tasks: [{ id: 'task-1', title: 'Bremsen prüfen' }],
            linesTotalGrossCents: 24000,
            approvalLimitCents: null,
            wishedDateDefault: null,
            terms: null,
          },
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/repair-orders/sign`), (route) => {
      signed = route.request().postDataJSON() as Record<string, unknown>
      return route.fulfill({ status: 201, json: { id: 'repair-order-1' } })
    })

    const draw = async () => {
      const canvas = page.getByTestId('check-in-signature-canvas')
      await canvas.scrollIntoViewIfNeeded()
      const box = (await canvas.boundingBox())!
      await page.mouse.move(box.x + 30, box.y + 40)
      await page.mouse.down()
      await page.mouse.move(box.x + 140, box.y + 90, { steps: 6 })
      await page.mouse.up()
    }

    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    await page.getByTestId('check-in-next').click()
    await page.getByTestId('check-in-next').click()
    await page.getByTestId('check-in-signed-by-name').fill('Alex Muster')
    await page.getByRole('checkbox', { name: deWorkshop.checkIn.review.signatureAcknowledgementAria }).check()
    await draw()
    await page.getByTestId('check-in-complete').click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.repairOrder.title })
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toContainText('Bremsen prüfen')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    await testInfo.attach('repair-order-dialog-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await draw()
    await dialog.getByRole('button', { name: deWorkshop.repairOrder.sign }).click()
    await expect(dialog).toHaveCount(0)
    expect(signed).toMatchObject({ channel: 'CHECK_IN', priceMode: 'LINES', signedByName: 'Alex Muster' })
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
  })

  test('WHEN a signature is required and a sheet is printed THEN the office can record a reason or upload the scan', async ({ page }, testInfo) => {
    await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: 'WO-2026-4909', status: 'INTAKE', tasks: [] })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/repair-orders`), (route) =>
      route.fulfill({
        json: {
          requirement: 'REQUIRED',
          isInternal: false,
          needed: true,
          blocksWorkStart: true,
          signed: false,
          approvedEstimate: false,
          waiver: null,
          documents: [
            {
              id: 'repair-order-paper', status: 'PRINTED', channel: 'PAPER', signedByName: null, signedAt: null,
              createdAt: new Date().toISOString(), priceMode: 'BY_EFFORT', upperLimitCents: null, termsVersion: null, hasScan: false,
            },
          ],
          unsignedTaskIds: [],
          // Present for a member who reads customer data: the card then offers the files and the upload.
          draft: {
            contentSha256: 'a'.repeat(64), customer: null, payer: null,
            vehicle: { make: 'VW', model: 'Golf', plate: 'W-TEST 1', vin: 'VINSYNTH000000001', mileage: 88000 },
            reportedIssue: null, tasks: [], linesTotalGrossCents: null, approvalLimitCents: null, wishedDateDefault: null, terms: null,
          },
        },
      }),
    )
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await page.getByRole('button', { name: deWorkshop.repairOrder.waiver.open }).click()
    const waiver = page.getByRole('dialog', { name: deWorkshop.repairOrder.waiver.title })
    await expect(waiver.getByRole('button', { name: deWorkshop.repairOrder.waiver.confirm })).toBeDisabled()
    await testInfo.attach('repair-order-waiver-dialog-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    await waiver.getByRole('button', { name: deWorkshop.repairOrder.cancel }).click()
    await expect(waiver).toHaveCount(0)

    await page.getByTestId('repair-order-card').getByRole('button', { name: deWorkshop.repairOrder.scan.open }).click()
    const upload = page.getByRole('dialog', { name: deWorkshop.repairOrder.scan.title })
    await expect(upload.getByLabel(deWorkshop.repairOrder.scan.file)).toBeVisible()
    await testInfo.attach('repair-order-scan-dialog-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
})
