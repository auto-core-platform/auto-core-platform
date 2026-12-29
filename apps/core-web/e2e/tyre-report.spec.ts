import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockPublicEstimateView, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { deErrorCode } from './helpers/de-errors'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }

const ORDER_ID = '80400000-0000-4000-8000-000000000001'
const CHECK_IN_ID = '80400000-0000-4000-8000-000000000002'
const TYRE_SET_ID = '80400000-0000-4000-8000-000000000003'
const VEHICLE_ID = '80400000-0000-4000-8000-000000000004'
const ORDER_PATH = `/workshop/orders/${ORDER_ID}`
const HOTEL_PATH = `/workshop/tyre-storage/${TYRE_SET_ID}`
const ORDER_ENDPOINT = `/api/workshop-orders/${ORDER_ID}/tyre-measurements`
const CHECK_IN_ENDPOINT = `/api/workshop-check-ins/${CHECK_IN_ID}/tyre-measurements`
const HOTEL_ENDPOINT = `/api/tyre-sets/${TYRE_SET_ID}/inspect`
const report = deWorkshop.tyreReport
const SIGNATURE_ON_PAD = '80400000-0000-4000-8000-000000000006'
const TASK_ID = '80400000-0000-4000-8000-000000000005'
const POSITIONS = ['FL', 'FR', 'RL', 'RR'] as const

type Measurement = typeof measurement
type Submission = { endpoint: string; body: { weightClass: string; wheels: Array<Record<string, unknown>> } }

async function mockTyreReport(page: Page, role = 'ADMIN', signed = false, hasCheckIn = true) {
  await page.addInitScript((activeRole) => {
    Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true })
    localStorage.setItem('e2e-active-role', activeRole)
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  }, role)
  const vehicle = createMockVehicle({ id: VEHICLE_ID, plate: 'W-SYNTH-804' })
  const order = createMockWorkshopOrder({
    id: ORDER_ID, vehicle, tasks: [],
    customer: createMockCustomer({ first_name: 'pilot', last_name: 'customer', email: 'pilot@example.com' }),
  })
  let latest: Measurement = {
    ...measurement, workshopOrderId: ORDER_ID, checkInId: CHECK_IN_ID,
    vehicleId: VEHICLE_ID, measuredByName: 'Synthetic inspector',
  }
  let hotelStatus = 'IN_STORAGE'
  let mountedSets: unknown[] = []
  let hasHistory = true
  let failSaves = false
  const submissions: Submission[] = []
  const forbiddenOrderFetches: string[] = []
  const completions: Array<{ signature_media_id: string }> = []
  const requestedPaths: string[] = []
  const uploadedOrderMedia: Array<{ id: string; purpose: string; mime_type: string; size_bytes: number; preview_url: string; processing_status: string }> = []
  const checkIn = {
    id: CHECK_IN_ID, workshop_order_id: ORDER_ID, status: 'DRAFT', revision: 1,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [],
    odometer: 88000, fuel_level: 60, inspection_id: null, content_sha256: null,
    completed_at: null, pdf_sha256: null,
    signature_media_id: signed ? 'signature-synthetic-804' : null,
    signed_by_name: signed ? 'pilot customer' : null,
    created_at: '2026-10-29T12:00:00Z', updated_at: '2026-10-29T12:00:00Z',
  }
  const tyreSet = () => ({
    id: TYRE_SET_ID, number: 'TS-000042', customerId: order.customer.id, vehicleId: VEHICLE_ID,
    siteId: 'e2e-site-1', locationId: 'rack-804', locationCode: 'SYNTH-A',
    label: 'Synthetic tyre set 804', season: 'SUMMER', tyreCount: 4, rimType: 'ALLOY',
    brand: 'Example', model: 'Road', dimension: '205/55 R16', dotCodes: ['1220'],
    treadDepthMm: 3.5, conditionNotes: null, status: hotelStatus,
    storedSince: '2026-10-01', plannedSwapOn: null, binLabel: 'A-804',
    customerName: 'pilot customer', vehiclePlate: vehicle.plate, events: [],
    latestMeasurement: { ...latest, tyreSetId: TYRE_SET_ID },
  })

  // Anchor at the origin so Vite's /src/api/ modules remain JavaScript.
  // Never forward an unhandled API request to a backend, including writes.
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const endpoint = new URL(route.request().url()).pathname
    const method = route.request().method()
    requestedPaths.push(endpoint)
    const json = (body: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    })
    if ([ORDER_ENDPOINT, CHECK_IN_ENDPOINT, HOTEL_ENDPOINT].includes(endpoint) && method === 'POST') {
      const body = route.request().postDataJSON() as Submission['body']
      submissions.push({ endpoint, body })
      if (failSaves) return json({ statusCode: 500, message: 'Internal server error' }, 500)
      if (body.wheels.some((wheel) => wheel.dot === '5420')) {
        return json({ statusCode: 400, code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'FL' } }, 400)
      }
      latest = {
        ...latest, id: 'measurement-saved-804',
        wheels: latest.wheels.map((wheel) => {
          const posted = body.wheels.find((entry) => entry.position === wheel.position)
          if (!posted) return wheel
          return {
            ...wheel,
            ...posted,
            treadInnerMm: Object.hasOwn(posted, 'treadInnerMm') ? Number(posted.treadInnerMm) : null,
            treadOuterMm: Object.hasOwn(posted, 'treadOuterMm') ? Number(posted.treadOuterMm) : null,
          }
        }),
      }
      return json(endpoint === HOTEL_ENDPOINT ? tyreSet() : latest, 201)
    }
    if (endpoint === `${ORDER_ENDPOINT}/media`) {
      if (method === 'POST') {
        const item = {
          id: `83200000-0000-4000-8000-00000000000${uploadedOrderMedia.length + 1}`,
          purpose: 'GENERAL',
          mime_type: 'image/jpeg',
          size_bytes: 128,
          preview_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          processing_status: 'READY',
        }
        uploadedOrderMedia.push(item)
        return json(item, 201)
      }
      return json({ data: uploadedOrderMedia })
    }
    if ([ORDER_ENDPOINT, CHECK_IN_ENDPOINT].includes(endpoint)) return json(createMockListResponse(hasHistory ? [latest] : []))
    if (endpoint === `/api/mechanic/tasks/${TASK_ID}`) {
      return json({ taskId: TASK_ID, taskTitle: 'Reifen', taskStatus: 'IN_PROGRESS', orderId: ORDER_ID, orderNumber: 'WO-2026-0003', vehicle: { id: VEHICLE_ID, make: 'VW', model: 'Golf', year: 2018, plate: 'W-SYNTH-804' }, hasOpenLaborEntry: false, odometer: null, lineItems: [], partLines: [] })
    }
    if (endpoint === `/api/workshop/orders/${ORDER_ID}`) {
      if (role === 'TECH') {
        forbiddenOrderFetches.push(endpoint)
        return json({ message: 'Office order access forbidden for TECH' }, 403)
      }
      return json(order)
    }
    if (endpoint === `/api/vehicles/${VEHICLE_ID}`) return json(vehicle)
    if (endpoint === `/api/tyre-sets/${TYRE_SET_ID}`) return json(tyreSet())
    if (endpoint === `/api/workshop/orders/${ORDER_ID}/check-in`) {
      if (!hasCheckIn && method === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '' })
      }
      if (method === 'PATCH') Object.assign(checkIn, route.request().postDataJSON(), { revision: checkIn.revision + 1 })
      return json(checkIn)
    }
    if (endpoint.endsWith('/check-in/complete') && method === 'POST') {
      completions.push(route.request().postDataJSON())
      Object.assign(checkIn, { status: 'COMPLETED', completed_at: '2026-10-29T12:30:00Z' })
      return json(checkIn)
    }
    if (endpoint.endsWith('/check-in/inspection')) return json({}, 404)
    if (endpoint.endsWith('/check-in/media') && method === 'POST') {
      checkIn.revision += 1
      return json({ id: SIGNATURE_ON_PAD, purpose: 'CHECK_IN_SIGNATURE', mime_type: 'image/png', size_bytes: 128, preview_url: null, processing_status: 'READY' }, 201)
    }
    if (endpoint.endsWith('/check-in/media')) return json({ data: [] })
    if (endpoint === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    if (endpoint === '/api/workshop/resources') return json({ mechanics: [], bays: [] })
    if (endpoint === '/api/inventory/locations') return json([])
    if (endpoint === '/api/me/sites') return json([])
    if (endpoint === `/api/tyre-sets/by-vehicle/${VEHICLE_ID}`) return json({ data: mountedSets })
    if (endpoint.startsWith('/api/tyre-sets/by-')) return json([])
    if (method !== 'GET') return json({ message: 'Unexpected synthetic write' }, 400)
    return json(createMockListResponse([]))
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return { submissions, completions, forbiddenOrderFetches, requestedPaths, setFailSaves: (fail: boolean) => { failSaves = fail }, setHotelStatus: (status: string) => { hotelStatus = status }, dropHistory: () => { hasHistory = false }, mountSet: (season: string) => { mountedSets = [{ ...tyreSet(), status: 'ON_VEHICLE', season }] },
    setStatuses: (statuses: Partial<Record<(typeof POSITIONS)[number], 'GOOD' | 'RECOMMENDED' | 'URGENT'>>, worstStatus: 'RECOMMENDED' | 'URGENT') => {
      latest = {
        ...latest,
        worstStatus,
        wheels: latest.wheels.map((wheel) => {
          const status = statuses[wheel.position as (typeof POSITIONS)[number]]
          return status ? { ...wheel, evaluation: { ...wheel.evaluation, status } } : wheel
        }),
      }
    },
    setDamages: (position: string, damages: string[]) => {
      latest = { ...latest, wheels: latest.wheels.map((wheel) => (wheel.position === position ? { ...wheel, damages } : wheel)) }
    },
  }
}

async function navigateToPlacement(page: Page, placement: 'order' | 'check-in' | 'hotel', role: 'ADMIN' | 'TECH' = 'ADMIN') {
  // AUT-4036: a mechanic reaches the report of an order from the own task.
  const orderPath = role === 'TECH' ? `${ORDER_PATH}?taskId=${TASK_ID}` : ORDER_PATH
  const path = placement === 'hotel' ? HOTEL_PATH : placement === 'check-in' ? `${ORDER_PATH}/check-in` : orderPath
  const localeReady = waitForDeNamespace(page, placement === 'hotel' ? 'inventory' : 'workshop', 1000)
  await new AutoCorePage(page, report.title).navigate(path)
  await localeReady
  if (placement === 'check-in') {
    await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
  }
  await expect(page.getByTestId('tyre-wheel-layout')).toBeVisible()
}

/** The order page says the verdict and the lowest tread in one line; the report opens below it. */
async function openOrderReport(page: Page) {
  const row = page.getByTestId('order-tyres-row')
  await expect(row).toContainText(deWorkshop.orderMeasurements.lowestTread.replace('{{mm}}', '3,5'))
  await row.getByRole('button', { name: deWorkshop.orderMeasurements.show, exact: true }).click()
  await expect(page.getByTestId('tyre-wheel-layout')).toBeVisible()
}

async function navigateToOrder(page: Page) {
  const localeReady = waitForDeNamespace(page, 'workshop', 1000)
  await new AutoCorePage(page, report.title).navigate(ORDER_PATH)
  await localeReady
  await openOrderReport(page)
}

function treadInput(scope: Locator | Page, position: keyof typeof report.positions) {
  return scope.getByRole('textbox', { name: `${report.positions[position]} ${report.treadLabel}`, exact: true })
}

async function fillTreads(scope: Locator) {
  for (const position of POSITIONS) await treadInput(scope, position).fill('4,25')
}

async function fillMeasurement(scope: Locator) {
  await fillTreads(scope)
  await scope.getByRole('textbox', { name: `${report.axles.front} ${report.fields.dot}`, exact: true }).fill('1220')
  await scope.getByRole('textbox', { name: `${report.axles.front} ${report.fields.brand}`, exact: true }).fill('Saved synthetic brand')
}

async function openMeasurement(page: Page, entity: 'workOrder' | 'tyreSet') {
  await page.locator(`[data-action-id="${entity}.recordTyreMeasurement"]`).click()
  const dialog = page.getByRole('dialog', { name: report.record })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/action=recordTyreMeasurement/)
  if (entity === 'tyreSet') await dialog.getByRole('checkbox', { name: report.record, exact: true }).check()
  return dialog
}

async function signOnPad(page: Page) {
  const canvas = page.getByTestId('check-in-signature-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + 30, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + 90, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByTestId('check-in-signature-error')).toHaveCount(0)
}

async function assertNoOverflow(scope: Locator) {
  expect(await scope.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
}

function assertSubmission(submission: Submission, endpoint: string) {
  expect(submission.endpoint).toBe(endpoint)
  expect(submission.body.weightClass).toBe('UP_TO_3500_KG')
  expect(submission.body.wheels.map((wheel) => wheel.position)).toEqual(POSITIONS)
  for (const wheel of submission.body.wheels) {
    expect(wheel).toMatchObject({ treadMiddleMm: 4.25, dot: '1220', season: 'SUMMER' })
    expect(wheel).not.toHaveProperty('treadInnerMm')
  }
}

test.describe('Synthetic tyre reports', () => {
  for (const width of [375]) {
    for (const placement of ['check-in'] as const) {
      test(`${placement} shows report cards without overflow at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 })
        await mockTyreReport(page)
        await navigateToPlacement(page, placement)
        await expect(page.getByText('Bewertung und Grenzwerte')).toHaveCount(0)
        const summary = page.getByTestId('tyre-report-set-summary')
        await expect(summary).toContainText('205/55 R16')
        await assertNoOverflow(summary)
        const layout = page.getByTestId('tyre-wheel-layout')
        for (const position of POSITIONS) {
          const card = layout.getByRole('article', { name: report.positions[position], exact: true })
          await expect(card).toBeVisible()
          await expect(card).not.toContainText('205/55 R16')
          await expect(card.locator('[data-worst-point="true"]')).toHaveText('3,5 mm')
          await expect(card).toContainText(report.reasons.TREAD_REPLACEMENT_RECOMMENDED)
          await assertNoOverflow(card)
        }
        await assertNoOverflow(layout)
        await assertNoOverflow(page.locator('html'))
        if (placement !== 'check-in') {
          const dialog = await openMeasurement(page, placement === 'hotel' ? 'tyreSet' : 'workOrder')
          await assertNoOverflow(dialog)
          await expect(treadInput(dialog, 'FL')).toBeVisible()
        }
      })
    }
  }

  test('work order maps a server DOT error to the wheel field and saves the corrected measurement', async ({ page }) => {
    const state = await mockTyreReport(page)
    await navigateToOrder(page)
    const dialog = await openMeasurement(page, 'workOrder')
    await fillMeasurement(dialog)
    const dot = dialog.getByRole('textbox', { name: `${report.axles.front} ${report.fields.dot}`, exact: true })
    await dot.fill('5420')
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dot).toHaveAttribute('aria-invalid', 'true')
    await expect(dot).toBeFocused()
    await expect(dialog.getByText(deErrorCode('TYRE_DOT_INVALID_WEEK'), { exact: true })).toBeVisible()
    await expect(dot).toHaveAttribute('aria-describedby', 'wheels.0.dot-error')
    await expect(dialog).toBeVisible()
    await dot.fill('1220')
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page).not.toHaveURL(/action=recordTyreMeasurement/)
    await expect(page.getByTestId('tyre-report-set-summary')).toContainText('Saved synthetic brand')
    expect(state.submissions).toHaveLength(2)
    assertSubmission(state.submissions[1], ORDER_ENDPOINT)
  })

  test('check-in keeps an unsaved measurement across steps and posts to the check-in endpoint', async ({ page }) => {
    const state = await mockTyreReport(page)
    await navigateToPlacement(page, 'check-in')
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: report.save, exact: true }) })
    await fillMeasurement(form)
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-review')).toBeVisible()
    await expect(form).toBeHidden()
    await page.getByRole('button', { name: deWorkshop.checkIn.actions.back, exact: true }).click()
    await expect(treadInput(form, 'FL')).toHaveValue('4,25')
    await form.getByRole('button', { name: report.save, exact: true }).click()
    await expect(page.getByTestId('tyre-report-set-summary')).toContainText('Saved synthetic brand')
    expect(state.submissions).toHaveLength(1)
    assertSubmission(state.submissions[0], CHECK_IN_ENDPOINT)
  })

  test('full and legacy DOT identifiers are submitted unchanged', async ({ page }) => {
    const state = await mockTyreReport(page)
    await navigateToOrder(page)
    const dialog = await openMeasurement(page, 'workOrder')
    await fillMeasurement(dialog)
    await dialog.getByRole('button', { name: report.singleWheel, exact: true }).first().click()
    await dialog.getByRole('textbox', { name: `${report.positions.FL} ${report.fields.dot}`, exact: true }).fill('DOT ABC4 1220')
    await dialog.getByRole('textbox', { name: `${report.positions.FR} ${report.fields.dot}`, exact: true }).fill('DOT ABC4 120')
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(state.submissions[0].body.wheels[0].dot).toBe('DOT ABC4 1220')
    expect(state.submissions[0].body.wheels[1].dot).toBe('DOT ABC4 120')
  })

  for (const resolution of ['save', 'discard'] as const) {
    test(`check-in cannot complete unsaved readings until ${resolution}`, async ({ page }, testInfo) => {
      const state = await mockTyreReport(page, 'ADMIN', true)
      await navigateToPlacement(page, 'check-in')
      const form = page.locator('form').filter({ has: page.getByRole('button', { name: report.save, exact: true }) })
      await fillMeasurement(form)
      await page.getByTestId('check-in-next').click()
      await page.getByRole('checkbox', { name: deWorkshop.checkIn.review.signatureAcknowledgementAria, exact: true }).check()
      await expect(page.getByTestId('check-in-complete')).toBeDisabled()
      await expect(page.getByRole('alert')).toHaveText(report.unsavedCheckIn)
      expect(state.completions).toEqual([])
      await page.getByRole('button', { name: deWorkshop.checkIn.actions.back, exact: true }).click()
      if (resolution === 'save') {
        await form.getByRole('button', { name: report.save, exact: true }).click()
        await expect(form.getByRole('button', { name: report.discard, exact: true })).toHaveCount(0)
      } else {
        await form.getByRole('button', { name: report.discard, exact: true }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: report.confirmDiscard, exact: true }).click()
        await expect(treadInput(form, 'FL')).toHaveValue('')
      }
      await page.getByTestId('check-in-next').click()
      // The signature stored with the draft does not count.
      await expect(page.getByTestId('check-in-complete')).toBeDisabled()
      await signOnPad(page)
      await expect(page.getByTestId('check-in-complete')).toBeEnabled()
      // Step 3 looks the same after discarding, so one picture is enough.
      if (resolution === 'save') {
        await testInfo.attach('tyre-report-complete-after-save-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
      }
      await page.getByTestId('check-in-complete').click()
      await expect(page.getByTestId('check-in-complete')).toHaveCount(0)
      expect(state.completions.map((body) => body.signature_media_id)).toEqual([SIGNATURE_ON_PAD])
      expect(state.submissions).toHaveLength(resolution === 'save' ? 1 : 0)
    })
  }

  test('hotel inspection opt-in saves wheel measurements and refreshes the latest report', async ({ page }) => {
    const state = await mockTyreReport(page)
    await navigateToPlacement(page, 'hotel')
    const dialog = await openMeasurement(page, 'tyreSet')
    await expect(dialog.getByText(report.noHotelPhotos)).toBeVisible()
    await expect(dialog.locator('input[type="file"]')).toHaveCount(0)
    await fillMeasurement(dialog)
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.getByTestId('tyre-report-set-summary')).toContainText('Saved synthetic brand')
    expect(state.submissions).toHaveLength(1)
    assertSubmission(state.submissions[0], HOTEL_ENDPOINT)
  })

  for (const { role, placement } of [
    { role: 'TECH', placement: 'order' },
    { role: 'TECH', placement: 'hotel' },
  ] as const) {
    test(`${role} reaches the same ${placement} inspection dialog through its registry button and Cmd+K`, async ({ page }) => {
      const state = await mockTyreReport(page, role)
      await navigateToPlacement(page, placement, role)
      const entity = placement === 'hotel' ? 'tyreSet' : 'workOrder'
      const dialog = await openMeasurement(page, entity)
      await expect(treadInput(dialog, 'FL')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const option = page.getByRole('option', { name: new RegExp(report.record) })
      await expect(option).toBeVisible()
      await option.click()
      await expect(dialog).toBeVisible()
      await expect(page).toHaveURL(/action=recordTyreMeasurement/)
      if (placement === 'hotel') {
        await dialog.getByRole('checkbox', { name: report.record, exact: true }).check()
        await expect(treadInput(dialog, 'FL')).toBeVisible()
        await page.keyboard.press('Escape')
        if (role === 'TECH') {
          await expect(page.getByRole('button', { name: deInventory.actions.checkOut, exact: true })).toBeVisible()
          state.setHotelStatus('RETURNED')
          await navigateToPlacement(page, 'hotel')
          await expect(page.getByRole('button', { name: deInventory.actions.checkIn, exact: true })).toBeVisible()
          await expect(page.locator('[data-action-id="tyreSet.recordTyreMeasurement"]')).toBeVisible()
        }
      }
      if (role === 'TECH') expect(state.forbiddenOrderFetches).toEqual([])
    })
  }

  test('opening work-order detail without a check-in logs zero 404 responses or console 404s and loads order tyre media', async ({ page }) => {
    const api404s: string[] = []
    const console404s: string[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() === 404) {
        api404s.push(`${response.status()} ${new URL(response.url()).pathname}`)
      }
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('404')) {
        console404s.push(message.text())
      }
    })

    const state = await mockTyreReport(page, 'ADMIN', false, false)
    await navigateToOrder(page)
    await page.waitForLoadState('networkidle')

    expect(api404s).toEqual([])
    expect(console404s).toEqual([])
    expect(state.requestedPaths).toContain(`${ORDER_ENDPOINT}/media`)
    expect(state.requestedPaths).not.toContain(`/api/workshop/orders/${ORDER_ID}/check-in/media`)
  })

  test('TECH opens work-order tyre measurement dialog without a check-in, sees photo slots, and uploads a wheel photo', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const state = await mockTyreReport(page, 'TECH', false, false)
    const localeReady = waitForDeNamespace(page, 'workshop', 1000)
    await new AutoCorePage(page, report.title).navigate(`${ORDER_PATH}?action=recordTyreMeasurement`)
    await localeReady

    const dialog = page.getByRole('dialog', { name: report.record })
    await expect(dialog).toBeVisible()
    const flPhotoInput = dialog.getByLabel(`${report.positions.FL} ${report.capture}`, { exact: true })
    await expect(flPhotoInput).toBeAttached()
    await flPhotoInput.setInputFiles({
      name: 'tyre-fl.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    })
    const flPhotoPreview = dialog.getByAltText(report.photo.replace('{{position}}', report.positions.FL))
    await expect(flPhotoPreview).toBeVisible()
    await testInfo.attach('work-order-tyre-photo-slot-tech-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(flPhotoPreview).toBeVisible()
    await flPhotoPreview.scrollIntoViewIfNeeded()
    await testInfo.attach('work-order-tyre-photo-slot-tech-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await fillMeasurement(dialog)
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(state.submissions).toHaveLength(1)
    expect(state.submissions[0].body.wheels[0].mediaId).toBe('83200000-0000-4000-8000-000000000001')
  })

  test('TECH at 768px finds the season of the mounted set prefilled and saves without picking one', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const state = await mockTyreReport(page, 'TECH', false, false)
    state.mountSet('WINTER')
    const localeReady = waitForDeNamespace(page, 'workshop', 1000)
    await new AutoCorePage(page, report.title).navigate(`${ORDER_PATH}?action=recordTyreMeasurement`)
    await localeReady

    const dialog = page.getByRole('dialog', { name: report.record })
    const season = dialog.getByLabel(report.fields.season, { exact: true })
    await expect(season).toHaveValue('WINTER')
    await fillTreads(dialog)
    await testInfo.attach('tyre-season-prefilled-mounted-set-tech-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(state.submissions).toHaveLength(1)
    expect(state.submissions[0].body.wheels.map((wheel) => wheel.season)).toEqual(['WINTER', 'WINTER', 'WINTER', 'WINTER'])
  })

  test('TECH opened from a task without a previous measurement finds the mounted season prefilled', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const state = await mockTyreReport(page, 'TECH', false, false)
    state.dropHistory()
    state.mountSet('WINTER')
    const localeReady = waitForDeNamespace(page, 'workshop', 1000)
    await new AutoCorePage(page, report.title).navigate(`${ORDER_PATH}?action=recordTyreMeasurement&taskId=${TASK_ID}`)
    await localeReady

    const dialog = page.getByRole('dialog', { name: report.record })
    await expect(dialog.getByLabel(report.fields.season, { exact: true })).toHaveValue('WINTER')
    await fillTreads(dialog)
    await testInfo.attach('tyre-season-prefilled-task-no-history-tech-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: report.save, exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(state.requestedPaths).toContain(`/api/mechanic/tasks/${TASK_ID}`)
    expect(state.submissions[0].body.wheels.map((wheel) => wheel.season)).toEqual(['WINTER', 'WINTER', 'WINTER', 'WINTER'])
  })

  test('check-in without a previous measurement names the missing season', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockTyreReport(page)
    state.dropHistory()
    const localeReady = waitForDeNamespace(page, 'workshop', 1000)
    await new AutoCorePage(page, report.title).navigate(`${ORDER_PATH}/check-in`)
    await localeReady
    await page.getByTestId('check-in-next').click()
    await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: report.save, exact: true }) })
    await fillTreads(form)
    await form.getByRole('button', { name: report.save, exact: true }).click()
    const season = form.getByLabel(report.fields.season, { exact: true })
    await expect(season).toHaveAttribute('aria-invalid', 'true')
    await expect(form.getByText(report.seasonRequired, { exact: true })).toBeVisible()
    await expect(form.getByText(report.invalidField, { exact: true })).toHaveCount(0)
    expect(state.submissions).toHaveLength(0)
    await testInfo.attach('tyre-season-required-check-in-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const [locale, localeWorkshop] of [['de', deWorkshop]] as const) {
    test(`shows every reason code on one line without truncation at 375px (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 1000 })
      const localeReport = localeWorkshop.tyreReport
      const reasonCases = [
        { code: 'TREAD_BELOW_LEGAL_MINIMUM', status: 'URGENT', expected: localeReport.reasons.TREAD_BELOW_LEGAL_MINIMUM.replace('{{value}}', '1,6') },
        { code: 'AT_WINTER_TREAD_INSUFFICIENT', status: 'URGENT', expected: localeReport.reasons.AT_WINTER_TREAD_INSUFFICIENT.replace('{{value}}', '4') },
        { code: 'DE_ALPINE_MISSING', status: 'URGENT', expected: localeReport.reasons.DE_ALPINE_MISSING },
        { code: 'TREAD_REPLACEMENT_RECOMMENDED', status: 'RECOMMENDED', expected: localeReport.reasons.TREAD_REPLACEMENT_RECOMMENDED },
        { code: 'DOT_REPLACEMENT_RECOMMENDED', status: 'RECOMMENDED', expected: localeReport.reasons.DOT_REPLACEMENT_RECOMMENDED },
        { code: 'DOT_LEGACY_OVER_20_YEARS', status: 'RECOMMENDED', expected: localeReport.reasons.DOT_LEGACY_OVER_20_YEARS },
        { code: 'DOT_CONDITION_CHECK_RECOMMENDED', status: 'RECOMMENDED', expected: localeReport.reasons.DOT_CONDITION_CHECK_RECOMMENDED },
        { code: 'AT_WINTER_RULE_NOTICE', status: 'RECOMMENDED', expected: localeReport.reasons.AT_WINTER_RULE_NOTICE },
        { code: 'UNSUPPORTED_COUNTRY', status: 'RECOMMENDED', expected: localeReport.reasons.UNSUPPORTED_COUNTRY },
      ] as const

      const allPositions = ['FL', 'FR', 'RL', 'RR', 'SPARE'] as const
      for (const batch of [reasonCases.slice(0, 5), reasonCases.slice(5)] as const) {
        await mockTyreReport(page)
        await page.addInitScript((lang) => {
          localStorage.setItem('acp:ui-language', lang)
        }, locale)
        await page.route(ORDER_ENDPOINT, (route) => {
          const batchMeasurement = {
            ...measurement,
            workshopOrderId: ORDER_ID,
            checkInId: CHECK_IN_ID,
            vehicleId: VEHICLE_ID,
            wheels: batch.map((item, idx) => ({
              ...measurement.wheels[idx % measurement.wheels.length],
              id: `wheel-${item.code}`,
              position: allPositions[idx],
              evaluation: {
                ...measurement.wheels[0].evaluation,
                status: item.status,
                reasonCodes: [item.code],
                thresholds: { ordinaryMinimumMm: 1.6, legalMinimumMm: 4, recommendedBelowMm: 4 },
              },
            })),
          }
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(createMockListResponse([batchMeasurement])),
          })
        })
        await new AutoCorePage(page, localeReport.title).navigate(ORDER_PATH)
        await openOrderReport(page)
        for (const [idx, item] of batch.entries()) {
          const card = page.getByTestId('tyre-wheel-layout').getByRole('article', {
            name: localeReport.positions[allPositions[idx]],
            exact: true,
          })
          const reasonEl = card.getByText(item.expected, { exact: true })
          await expect(reasonEl).toBeVisible()
          const metrics = await reasonEl.evaluate((el) => {
            const range = document.createRange()
            range.selectNodeContents(el)
            return {
              lineCount: range.getClientRects().length,
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
            }
          })
          expect(metrics.lineCount, `${locale} ${item.code}`).toBe(1)
          expect(metrics.scrollWidth, `${locale} ${item.code}`).toBeLessThanOrEqual(metrics.clientWidth + 1)
          await assertNoOverflow(card)
          if (item.code === 'AT_WINTER_RULE_NOTICE') {
            const infoButton = card.getByRole('button', { name: localeReport.reasonInfoAria, exact: true })
            const box = await infoButton.boundingBox()
            expect(box?.width, `${locale} info button width`).toBeGreaterThanOrEqual(44)
            expect(box?.height, `${locale} info button height`).toBeGreaterThanOrEqual(44)
            await infoButton.click()
            await expect(page.getByText(localeReport.reasonDetails.AT_WINTER_RULE_NOTICE, { exact: true })).toBeVisible()
          }
        }
      }
    })
  }
})

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test.describe('Public estimate approval tyre report (AUT-805)', () => {
  test('renders read-only tyre report above estimate lines with token-bound photo and attaches screenshots', async ({ page }, testInfo) => {
    const token = 'A'.repeat(43)
    const publicView = createMockPublicEstimateView({
      tyre_report: {
        measured_at: measurement.measuredAt,
        country: measurement.country,
        weight_class: measurement.weightClass,
        weight_class_source: measurement.weightClassSource,
        source: measurement.source,
        worst_status: measurement.worstStatus,
        wheels: measurement.wheels.map((wheel) => ({
          position: wheel.position,
          tread_inner_mm: wheel.treadInnerMm,
          tread_middle_mm: wheel.treadMiddleMm,
          tread_outer_mm: wheel.treadOuterMm,
          brand: wheel.brand,
          model: wheel.model,
          size: wheel.size,
          dot: wheel.dot,
          season: wheel.season,
          construction: wheel.construction,
          winter_marking: wheel.winterMarking,
          evaluation: wheel.evaluation,
          has_photo: wheel.position === 'FL',
        })),
      },
    })

    await page.route('**/api/public/estimate-approvals/**', async (route) => {
      const url = new URL(route.request().url()).pathname
      if (url.endsWith(`/tyre-photos/FL`)) {
        return route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG })
      }
      if (url.endsWith(`/${token}`)) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(publicView) })
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'ESTIMATE_APPROVAL_NOT_FOUND' }) })
    })

    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`/approve/${token}`)
    const tyreHeading = page.getByRole('heading', { name: report.title })
    await expect(tyreHeading).toBeVisible()
    const lineItems = page.getByRole('list', { name: deWorkshop.publicEstimateApproval.lineItemsAria })
    await expect(lineItems).toBeVisible()
    const photo = page.getByRole('img', { name: report.photo.replace('{{position}}', report.positions.FL) })
    await expect(photo).toBeVisible()
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

    const summary = page.getByTestId('tyre-report-set-summary')
    const layout = page.getByTestId('tyre-wheel-layout')
    const assertIntactLabelsAndNoOverflow = async () => {
      await assertNoOverflow(summary)
      await assertNoOverflow(layout)
      await assertNoOverflow(page.locator('html'))
      for (const label of ['Winterkennzeichnung', 'Sommerreifen', 'Reifenalter']) {
        const dt = summary.locator('dt, dd').filter({ hasText: label }).first()
        const lineCount = await dt.evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return range.getClientRects().length
        })
        expect(lineCount).toBe(1)
      }
      for (const card of await layout.getByRole('article').all()) {
        await assertNoOverflow(card)
      }
    }

    await assertIntactLabelsAndNoOverflow()
    await testInfo.attach('public-estimate-tyre-report-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await assertIntactLabelsAndNoOverflow()
    await expect(tyreHeading).toBeVisible()
    await expect(photo).toBeVisible()
    await expect(lineItems).toBeVisible()
    await testInfo.attach('public-estimate-tyre-report-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

async function showTreadAboveOrderFooter(page: Page, card: Locator) {
  const tread = card.getByTestId('tyre-minimum-tread')
  const points = card.locator('dl').first()
  await tread.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }))
  const footer = page.locator('[data-sticky-bottom-chrome]')
  await expect(tread).toBeVisible()
  await expect(points).toBeVisible()
  const treadBox = await tread.boundingBox()
  const pointsBox = await points.boundingBox()
  const footerBox = await footer.boundingBox()
  expect(treadBox).toBeTruthy()
  expect(pointsBox).toBeTruthy()
  if (footerBox && treadBox && pointsBox) {
    expect(treadBox.y + treadBox.height).toBeLessThanOrEqual(footerBox.y + 1)
    expect(pointsBox.y + pointsBox.height).toBeLessThanOrEqual(footerBox.y + 1)
  }
}

async function expectSingleValueWheel(card: Locator) {
  await expect(card.getByTestId('tyre-minimum-tread')).toHaveText('3,5 mm')
  await expect(card.locator('dd').nth(0)).toHaveText('—')
  await expect(card.locator('dd').nth(1)).toHaveText('3,5 mm')
  await expect(card.locator('dd').nth(2)).toHaveText('—')
}

test.describe('Single tread value per wheel', () => {
  test('WHEN only the middle tread is entered THEN save omits inner and outer and the report shows the minimum', async ({ page }, testInfo) => {
    const state = await mockTyreReport(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await navigateToOrder(page)
    const dialog = await openMeasurement(page, 'workOrder')
    const middle = treadInput(dialog, 'FL')
    await expect(middle).toHaveClass(/min-h-11/)
    await expect(dialog.getByRole('textbox', { name: `${report.positions.FL} ${report.fields.treadInnerMm}`, exact: true })).toHaveCount(0)
    for (const position of POSITIONS) await treadInput(dialog, position).fill('3,5')
    const save = dialog.getByRole('button', { name: report.save, exact: true })
    const lastMiddle = treadInput(dialog, 'RR')
    // The last wheel's detail fields sit between Mitte and Speichern, so 812px hides one of them.
    await page.setViewportSize({ width: 375, height: 1400 })
    await lastMiddle.evaluate((element) => {
      let scroller: HTMLElement | null = element.parentElement
      while (scroller) {
        const style = getComputedStyle(scroller)
        if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break
        scroller = scroller.parentElement
      }
      if (!scroller) {
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
        return
      }
      scroller.scrollTop += element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8
    })
    await expect(save).toBeEnabled()
    await expect(save).toBeInViewport()
    await expect(lastMiddle).toBeInViewport()
    await expect(lastMiddle).toHaveValue('3,5')
    await assertNoOverflow(dialog)
    await testInfo.attach('tyre-minimum-form-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await save.click()
    await expect(dialog).toBeHidden()
    expect(state.submissions).toHaveLength(1)
    for (const wheel of state.submissions[0].body.wheels) {
      expect(wheel.treadMiddleMm).toBe(3.5)
      expect(wheel).not.toHaveProperty('treadInnerMm')
      expect(wheel).not.toHaveProperty('treadOuterMm')
    }

    await page.setViewportSize({ width: 375, height: 812 })
    const card = page.getByRole('article', { name: report.positions.FL, exact: true })
    await expectSingleValueWheel(card)
    await showTreadAboveOrderFooter(page, card)
    await assertNoOverflow(page.locator('html'))
    await testInfo.attach('tyre-minimum-report-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await expectSingleValueWheel(card)
    await showTreadAboveOrderFooter(page, card)
    await assertNoOverflow(page.locator('html'))
    await testInfo.attach('tyre-minimum-report-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Tyre set number and wheel damages (AUT-1199)', () => {
  test('WHEN a reading has damages THEN the set detail shows its number and the damages on that wheel', async ({ page }, testInfo) => {
    const state = await mockTyreReport(page)
    state.setDamages('FL', ['Flanke eingerissen', 'Felge verkratzt'])
    await navigateToPlacement(page, 'hotel')

    const number = page.getByTestId('tyre-set-number')
    await expect(number).toHaveText('TS-000042')
    await expect(page.locator('.tyre-set-print-tag')).toContainText('TS-000042')

    const flCard = page.getByRole('article', { name: report.positions.FL, exact: true })
    const damages = flCard.getByTestId('tyre-wheel-damages')
    await expect(damages).toContainText(report.damages)
    await expect(damages.getByRole('listitem')).toHaveText(['Flanke eingerissen', 'Felge verkratzt'])
    const frCard = page.getByRole('article', { name: report.positions.FR, exact: true })
    await expect(frCard.getByTestId('tyre-wheel-damages')).toHaveCount(0)
    await assertNoOverflow(page.locator('html'))

    // Print media: the A6 tag shows the number as text and no QR code (the QR comes from QR-Scan).
    await page.emulateMedia({ media: 'print' })
    const tag = page.locator('.tyre-set-print-tag')
    await expect(tag).toBeVisible()
    await expect(tag.getByText('Nr.: TS-000042').first()).toBeVisible()
    await expect(tag.locator('svg, canvas, img')).toHaveCount(0)
    await testInfo.attach('tyre-set-print-tag-number-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a reading has damages at 375px THEN its number and the damages fit the phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockTyreReport(page)
    state.setDamages('FL', ['Flanke eingerissen', 'Felge verkratzt'])
    await navigateToPlacement(page, 'hotel')

    await expect(page.getByTestId('tyre-set-number')).toHaveText('TS-000042')
    const damages = page.getByRole('article', { name: report.positions.FL, exact: true }).getByTestId('tyre-wheel-damages')
    await expect(damages.getByRole('listitem')).toHaveText(['Flanke eingerissen', 'Felge verkratzt'])
    await assertNoOverflow(page.locator('html'))
    await damages.scrollIntoViewIfNeeded()
    await testInfo.attach('tyre-set-number-damages-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Compact tyre set detail (AUT-2259)', () => {
  const SIZE = '205/55 R16'
  const LOCALES = [
    { language: 'de', urgent: 'Dringender Handlungsbedarf', storageTitle: deInventory.tyreStorage.detail.storageTitle, dimension: 'Dimension', positions: deWorkshop.tyreReport.positions },
    { language: 'en', urgent: enEnums.tyreMeasurementStatus.URGENT, storageTitle: enInventory.tyreStorage.detail.storageTitle, dimension: 'Dimension', positions: enWorkshop.tyreReport.positions },
  ] as const

  for (const { language, urgent: URGENT, storageTitle, dimension, positions } of LOCALES) for (const [width, height] of [[375, 812], [1280, 800]] as const) {
    test(`WHEN every wheel is urgent THEN the urgency shows once and the size is not repeated under Lagerung (${language} ${width})`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
      const state = await mockTyreReport(page)
      state.setStatuses({ FL: 'URGENT', FR: 'URGENT', RL: 'URGENT', RR: 'URGENT' }, 'URGENT')
      await page.setViewportSize({ width, height })
      await navigateToPlacement(page, 'hotel')

      await expect(page.getByText(URGENT, { exact: true })).toHaveCount(1)
      const summary = page.getByTestId('tyre-report-set-summary')
      await expect(summary.getByText(SIZE, { exact: true })).toBeVisible()
      const storage = page
        .locator('.tyre-set-detail .no-print.grid')
        .filter({ hasText: storageTitle })
      await expect(storage).toBeVisible()
      await expect(storage).not.toContainText(SIZE)
      await expect(storage).not.toContainText(dimension)
      await assertNoOverflow(page.locator('html'))
      await testInfo.attach(`aut-2259-tyre-set-urgent-once-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN one wheel is urgent and the others are not THEN only that wheel carries the urgency label (${language} ${width})`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
      const state = await mockTyreReport(page)
      state.setStatuses({ FL: 'URGENT', FR: 'RECOMMENDED', RL: 'RECOMMENDED', RR: 'RECOMMENDED' }, 'URGENT')
      await page.setViewportSize({ width, height })
      await navigateToPlacement(page, 'hotel')

      const urgentWheel = page.getByRole('article', { name: positions.FL, exact: true })
      await expect(urgentWheel.getByText(URGENT, { exact: true })).toBeVisible()
      for (const position of ['FR', 'RL', 'RR'] as const) {
        const wheel = page.getByRole('article', { name: positions[position], exact: true })
        await expect(wheel.getByText(URGENT, { exact: true })).toHaveCount(0)
      }
      await assertNoOverflow(page.locator('html'))
      await testInfo.attach(`aut-2259-tyre-set-single-urgent-wheel-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})

// AUT-1129: per-axle measurement form. Titles tagged @mobile run in the `chromium-mobile` project (375x812, touch), the rest at 1280.
test.describe('Per-axle tyre measurement form (AUT-1129)', () => {
  async function openHotelForm(page: Page) {
    const state = await mockTyreReport(page)
    await navigateToPlacement(page, 'hotel')
    const dialog = await openMeasurement(page, 'tyreSet')
    return { state, dialog }
  }

  test('@mobile WHEN the last field is focused with the keyboard open THEN the save button stays inside the viewport', { tag: ['@smoke'] }, async ({ page }, testInfo) => {
    const { dialog } = await openHotelForm(page)

    await test.step('front axle: left and right treads side by side, one Rad einzeln link per axle', async () => {
      const left = await treadInput(dialog, 'FL').boundingBox()
      const right = await treadInput(dialog, 'FR').boundingBox()
      expect(left && right && Math.abs(left.y - right.y) < 2 && right.x > left.x + left.width - 1).toBe(true)
      expect(left?.height).toBeGreaterThanOrEqual(44)
      await expect(dialog.getByRole('button', { name: report.singleWheel, exact: true })).toHaveCount(1)
      await expect(dialog.getByRole('textbox', { name: `${report.axles.rear} ${report.fields.dot}`, exact: true })).toHaveCount(0)
      await assertNoOverflow(dialog)
      await testInfo.attach('tyre-axle-form-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await test.step('save button stays inside the viewport with the keyboard open', async () => {
      await fillMeasurement(dialog)
      const last = treadInput(dialog, 'RR')
      await last.focus()
      // Playwright cannot raise the iOS keyboard; shrinking the viewport is what Android's resizes-content does.
      await page.setViewportSize({ width: 375, height: 480 })
      const save = dialog.getByRole('button', { name: report.save, exact: true })
      await expect.poll(() => dialog.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(480)
      await expect(save).toBeInViewport()
      // A real browser scrolls the focused field into view after the resize.
      await last.scrollIntoViewIfNeeded()
      await expect(last).toBeInViewport()
      const lastBox = await last.boundingBox()
      const box = await save.boundingBox()
      expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThanOrEqual((box?.y ?? 0) + 1)
      expect(box?.height).toBeGreaterThanOrEqual(44)
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(480)
      await assertNoOverflow(dialog)
      await testInfo.attach('tyre-save-above-keyboard-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
