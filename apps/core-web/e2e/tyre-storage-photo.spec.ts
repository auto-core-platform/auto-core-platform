import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { trackFlowErrors } from './helpers/flow-errors'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const POSITIONS = deWorkshop.tyreReport.positions
const TREAD_FIELD = 'Geringste Profiltiefe (mm)'
const PHOTO_ID = '83200000-0000-4000-8000-000000000021'
/** 1x1 PNG, so the preview renders without any network access. */
const PREVIEW =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const returnedSet = {
  id: 'tyre-set-1', number: 'TS-000042', customerId: 'cust-1', vehicleId: 'veh-1', siteId: 'site-1', locationId: null,
  label: 'Winter 18"', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY', dimension: '225/45 R18', dotCodes: [],
  status: 'RETURNED', binLabel: null, customerName: 'Demo Kunde', vehiclePlate: 'W-TEST-1', events: [],
}

async function mockRoutes(page: Page, options: { uploadStatus?: number; set?: object; media?: object[] } = {}) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true })
  })
  const submissions: Array<{ wheels: Array<{ position: string; mediaId?: string }> }> = []
  const uploads: string[] = []
  let current: object = options.set ?? returnedSet
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) => route.fulfill({ json: current }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/tyre-measurements/media'), (route) =>
    route.fulfill({ json: { data: options.media ?? [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-storage/tyre-measurements/media'), async (route) => {
    uploads.push(route.request().method())
    if (options.uploadStatus && options.uploadStatus >= 400) {
      await route.fulfill({ status: options.uploadStatus, json: { code: 'TYRE_MEASUREMENT_MEDIA_INVALID', message: 'invalid' } })
      return
    }
    await route.fulfill({
      status: 201,
      json: { id: PHOTO_ID, purpose: 'GENERAL', mime_type: 'image/jpeg', size_bytes: 100, preview_url: PREVIEW, processing_status: 'READY' },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'), async (route) => {
    submissions.push(route.request().postDataJSON())
    current = { ...returnedSet, status: 'IN_STORAGE', locationId: 'loc-1' }
    await route.fulfill({ json: current })
  })
  return { submissions, uploads }
}

function einlagernStep(page: Page, step: 'set' | 'measurement' | 'storage'): Locator {
  return page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps[step] })
}

async function openEinlagern(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
  await waitForDeNamespace(page, 'inventory')
  await expect(page.getByRole('heading', { name: 'Winter 18"' })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
  const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
  await expect(einlagernStep(page, 'measurement')).toHaveAttribute('aria-current', 'step')
  for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
    await page.getByLabel(`${POSITIONS[position]} ${TREAD_FIELD}`).fill('4,5')
  }
  return dialog
}

function photoInput(page: Page) {
  return page.getByLabel(`${POSITIONS.FL} ${deWorkshop.tyreReport.capture}`)
}

test.describe('Reifenlager: Reifenfoto beim Einlagern (AUT-2102)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('Foto je Rad ohne Auftrag aufnehmen und mit dem Einlagern speichern', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const errors = trackFlowErrors(page)
    const { submissions, uploads } = await mockRoutes(page)
    const dialog = await openEinlagern(page)

    await photoInput(page).setInputFiles({ name: 'fl.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) })
    const preview = dialog.getByRole('img', { name: `Reifenfoto: ${POSITIONS.FL}` })
    await expect(preview).toBeVisible()
    await preview.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2102-einlagern-photo-attached-de-768', { body: await page.screenshot(), contentType: 'image/png' })

    await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.storage)
    await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /RACK-A/ }).click()
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()

    expect(uploads).toEqual(['POST'])
    expect(submissions).toHaveLength(1)
    expect(submissions[0].wheels.find((wheel) => wheel.position === 'FL')?.mediaId).toBe(PHOTO_ID)
    expect(errors.consoleErrors).toEqual([])
    expect(errors.failedResponses).toEqual([])
  })

  test('zeigt den Fehler und behält die Eingaben, wenn das Foto nicht hochgeladen werden kann', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await mockRoutes(page, { uploadStatus: 422 })
    const dialog = await openEinlagern(page)

    await photoInput(page).setInputFiles({ name: 'fl.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) })
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByRole('img', { name: /Reifenfoto/ })).toHaveCount(0)
    await expect(page.getByLabel(`${POSITIONS.FL} ${TREAD_FIELD}`)).toHaveValue('4,5')
    await testInfo.attach('aut-2102-einlagern-photo-error-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Satzdetail zeigt das Foto beim Reifenbericht, ohne Foto bleibt es leer', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const wheels = measurement.wheels.map((wheel) => (wheel.position === 'FL' ? { ...wheel, mediaId: PHOTO_ID } : wheel))
    await mockRoutes(page, {
      set: { ...returnedSet, status: 'IN_STORAGE', locationId: 'loc-1', latestMeasurement: { ...measurement, wheels } },
      media: [{ id: PHOTO_ID, purpose: 'GENERAL', mime_type: 'image/jpeg', size_bytes: 100, preview_url: PREVIEW, processing_status: 'READY' }],
    })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    const photo = page.getByRole('img', { name: `Reifenfoto: ${POSITIONS.FL}` })
    await expect(photo).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('img', { name: `Reifenfoto: ${POSITIONS.FR}` })).toHaveCount(0)
    await photo.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2102-detail-photo-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
