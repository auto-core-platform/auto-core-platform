import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { openOrderNotices } from './utils/workshop-order-page'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'order-aut2002'
const BOOKING_ID = 'booking-aut2002'

const costPreview = {
  dailyRateCents: 3900,
  plannedDays: 2,
  actualDays: 3,
  lateDays: 1,
  suggestedCents: 11700,
  fuelOut: 80,
  workshopOrderId: ORDER_ID,
  orderInvoiced: true,
  splitInvoicingEnabled: true,
}

const loanerSummary = {
  id: BOOKING_ID,
  status: 'HANDED_OVER',
  plannedFrom: '2026-12-01T08:00:00.000Z',
  plannedTo: '2026-12-05T18:00:00.000Z',
  loanerVehicleId: 'loaner-1',
  displayName: 'Polo Ersatz',
  vehicleMake: 'VW',
  vehicleModel: 'Polo',
  vehiclePlate: 'W-ERS1UA',
}

/** Console errors (failed resource loads included), page errors, failed requests and HTTP >= 400 responses. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

async function openOrder(
  page: Page,
  options: { status: string; loaner: Record<string, unknown> | null; returnStatus?: number; terms?: Record<string, unknown> },
) {
  const state = { loanerClosed: false, handedOver: false, signatures: [] as Record<string, unknown>[] }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  // App shell and side panels of the order page: empty answers, so an unmocked 5xx cannot hide in the error check.
  const emptyPaths = [
    '/api/saved-views',
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    '/api/vehicles/veh-123/inspection-records',
    '/api/vehicles/veh-123/notices',
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ mechanics: [], bays: [], resources: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  // No check-in record yet: the footer decides its single primary action from it.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '' }))
  for (const path of emptyPaths) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) =>
    route.fulfill(json(createMockWorkshopOrder().vehicle)),
  )
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => {
    const order = {
      ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0006' }),
      status: options.status,
      loanerBooking: state.loanerClosed
        ? null
        : state.handedOver && options.loaner
          ? { ...options.loaner, status: 'HANDED_OVER' }
          : options.loaner,
    }
    return route.fulfill(json(order))
  })
  for (const sub of ['estimates', 'mechanic-findings', 'communications', 'warranty-claims']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  // The return dialog reads the booking list to name the next reservation of the car (AUT-2018).
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) => route.fulfill(json({ data: [] })))
  // The hand-over dialog reads the Pickerl of the booked car from the booking detail (AUT-3997).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}`), (route) =>
    route.fulfill(json({ id: BOOKING_ID })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/return-cost-preview`), (route) =>
    route.fulfill(json(costPreview)),
  )
  for (const action of ['no-show', 'cancel']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/${action}`), (route) => {
      state.loanerClosed = true
      return route.fulfill(json({ id: BOOKING_ID, status: action === 'cancel' ? 'CANCELLED' : 'NO_SHOW' }, 201))
    })
  }
  const protocol = () => ({ terms: options.terms ?? null, signatures: state.signatures, damageClaimDueOn: null, damageClaimRule: null })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/protocol`), (route) =>
    route.fulfill(json(protocol())),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/signatures`), (route) => {
    const body = route.request().postDataJSON() as { phase: string; signedByName: string }
    state.signatures.push({ phase: body.phase, signedByName: body.signedByName, signedAt: new Date().toISOString() })
    return route.fulfill(json(protocol(), 201))
  })
  // The work order only knows the booking id: protocol page, hand-over and return dialog read the booking.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}`), (route) =>
    route.fulfill(
      json({
        ...loanerSummary,
        status: 'HANDED_OVER',
        customerId: 'cust-1',
        handedOverAt: '2026-12-01T08:05:00.000Z',
        returnedAt: null,
        odometerOut: 15000,
        fuelOut: 25,
        driverLicenceChecked: true,
        customer: { id: 'cust-1', firstName: 'Erika', lastName: 'Muster', companyName: null },
        loanerVehicle: { id: 'loaner-1', displayName: 'Polo Ersatz', siteId: 'site-1', dailyRateCents: null, vehicle: { make: 'VW', model: 'Polo', plate: 'W-ERS1UA' }, legalEntity: null },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/damages`), (route) =>
    route.fulfill(json({ atHandover: [], newAtReturn: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/last-odometer'), (route) =>
    route.fulfill(json({ odometer: null, recordedAt: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/damages'), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/hand-over`), (route) => {
    state.handedOver = true
    return route.fulfill(json({ id: BOOKING_ID, status: 'HANDED_OVER' }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/loaner-bookings/${BOOKING_ID}/return`), (route) => {
    if (options.returnStatus && options.returnStatus >= 400) return route.fulfill(json({ message: 'Rückgabe fehlgeschlagen' }, options.returnStatus))
    state.loanerClosed = true
    return route.fulfill(json({ id: BOOKING_ID, status: 'RETURNED', feeOutcome: 'ORDER_INVOICED' }, 201))
  })
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

async function fillReturn(page: Page) {
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Kilometerstand').fill('15100')
  await dialog.getByRole('radio', { name: '¼' }).click()
}

test.describe('Workshop order with open loaner (AUT-2002)', () => {
  test('invoiced order with handed-over loaner warns and the return is recorded in place', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await openOrder(page, { status: 'INVOICED', loaner: loanerSummary })

    await openOrderNotices(page)
    const notice = page.getByTestId('order-open-loaner-notice')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(DE_WORKSHOP.orderHeader.loanerOpenTitle)
    await expect(notice).toContainText('W-ERS1UA')
    await testInfo.attach('order-open-loaner-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await notice.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerOpenReturn }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByTestId('loaner-booking-headline')).toContainText('W-ERS1UA · VW Polo · Erika Muster · bis')
    await fillReturn(page)
    await expect(page.getByTestId('loaner-handover-summary')).toContainText('15.000 km · 25 %')
    await expect(page.getByTestId('loaner-return-diff')).toContainText('100 km')
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await testInfo.attach('order-open-loaner-return-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByTestId('order-open-loaner-notice')).toHaveCount(0)
    await expect(page.getByTestId('order-loaner-actions')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('order-open-loaner-returned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('reserved loaner actions', () => {
    const cases = [
      { action: 'no-show', open: DE_WORKSHOP.orderHeader.loanerOpenNoShow, confirm: 'Nicht erschienen' },
      { action: 'cancel', open: DE_WORKSHOP.orderHeader.loanerOpenCancel, confirm: 'Buchung stornieren' },
    ]
    for (const { action, open, confirm } of cases) {
      test(`${action} from the notice removes the notice`, async ({ page }, testInfo) => {
        const errors = collectBrowserErrors(page)
        await page.setViewportSize({ width: 375, height: 800 })
        await openOrder(page, { status: 'COMPLETED', loaner: { ...loanerSummary, status: 'RESERVED' } })
        await openOrderNotices(page)
        const notice = page.getByTestId('order-open-loaner-notice')
        await notice.getByRole('button', { name: open }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: confirm }).click()
        await expect(notice).toHaveCount(0)
        expect(errors).toEqual([])
        await testInfo.attach(`order-open-loaner-${action}-done-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })

  // AUT-2524: the header badge must not keep "Reserviert" after "Übergabe speichern" (no reload).
  for (const width of [375, 1280]) {
    test(`hand-over updates the header badge without reload (de, ${width}px)`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      await page.setViewportSize({ width, height: 900 })
      await openOrder(page, { status: 'COMPLETED', loaner: { ...loanerSummary, status: 'RESERVED' } })
      const actions = page.getByTestId('order-loaner-actions')
      // The state stands as a badge in the head of the loaner card.
      const card = page.getByTestId('order-loaner-card')
      await expect(card.getByText('Reserviert', { exact: true })).toBeVisible()
      await actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver }).click()
      await page.getByRole('dialog').getByLabel('Kilometerstand').fill('15000')
      await page.getByRole('radio', { name: '¼' }).click()
      await page.getByLabel('Führerschein geprüft').check()
      await page.getByLabel('Ohne Ablaufdatum').check()
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(card).not.toContainText('Reserviert')
      await expect(card.getByText('Übergeben', { exact: true })).toBeVisible()
      await expect(actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver })).toHaveCount(0)
      await expect(actions.getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerExtend })).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`order-loaner-handed-over-badge-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('AUT-3992: hand-over on the order leads to the signed protocol (de, 375px)', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page, {
      status: 'COMPLETED',
      loaner: { ...loanerSummary, status: 'RESERVED' },
      terms: {
        version: 1,
        language: 'de',
        text: 'Sie haften für Schäden, die Sie verschuldet haben.',
        returnPlace: null,
        deductibleCents: 100000,
        dailyRateCents: null,
        freeKm: null,
        pricePerKmCents: null,
        insuranceNote: null,
      },
    })
    await page.getByTestId('order-loaner-actions').getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver }).click()
    await page.getByRole('textbox', { name: 'Kilometerstand' }).fill('15000')
    await page.getByRole('radio', { name: '¼' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()

    const dialog = page.getByRole('dialog', { name: 'Jetzt unterschreiben' })
    await expect(dialog.getByTestId('loaner-deductible')).toContainText('1.000,00')
    await dialog.getByTestId('check-in-signed-by-name').fill('Erika Muster')
    await dialog.getByRole('checkbox').check()
    const canvas = dialog.getByTestId('check-in-signature-canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + 20, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(box.x + 120, box.y + 60, { steps: 5 })
    await page.mouse.up()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await testInfo.attach('loaner-handover-sign-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Unterschrift speichern' }).click()
    await expect(dialog).toBeHidden()

    await page.getByTestId('order-loaner-actions').getByRole('link', { name: 'Protokoll' }).click()
    const signed = page.getByTestId('loaner-signed-HANDOVER')
    await expect(signed).toContainText('Erika Muster')
    await expect(signed.getByRole('button', { name: /PDF/ })).toBeVisible()
    expect(errors).toEqual([])
    await signed.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('loaner-handover-signed-protocol-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a failed return keeps the dialog and the notice', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openOrder(page, { status: 'INVOICED', loaner: loanerSummary, returnStatus: 500 })
    await openOrderNotices(page)
    const button = page.getByTestId('order-open-loaner-notice').getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerOpenReturn })
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await button.click()
    await fillReturn(page)
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.locator('[data-sonner-toast][data-type="error"]').first()).toBeVisible()
    await expect(page.getByRole('dialog')).toBeVisible()
    await testInfo.attach('order-open-loaner-return-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const flow of ['handover', 'return'] as const) {
    test(`AUT-3980: ${flow} on the order asks before discarding and saves the begun damage (de, 390px)`, async ({ page }, testInfo) => {
      const errors = collectBrowserErrors(page)
      await page.setViewportSize({ width: 390, height: 844 })
      const handover = flow === 'handover'
      await openOrder(page, handover ? { status: 'COMPLETED', loaner: { ...loanerSummary, status: 'RESERVED' } } : { status: 'INVOICED', loaner: loanerSummary })
      if (!handover) await openOrderNotices(page)
      const trigger = handover
        ? page.getByTestId('order-loaner-actions').getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerHandOver })
        : page.getByTestId('order-open-loaner-notice').getByRole('button', { name: DE_WORKSHOP.orderHeader.loanerOpenReturn })
      await trigger.click()
      await fillReturn(page)
      if (handover) await page.getByLabel('Führerschein geprüft').check()
      if (handover) await page.getByLabel('Ohne Ablaufdatum').check()
      await page.getByRole('button', { name: 'Dach' }).click()
      await page.getByLabel('Beschreibung').fill('Delle')

      await page.keyboard.press('Escape')
      const prompt = page.getByRole('alertdialog')
      await expect(prompt).toContainText('Eingaben verwerfen?')
      await testInfo.attach(`order-loaner-${flow}-discard-prompt-de-390`, { body: await page.screenshot(), contentType: 'image/png' })
      await prompt.getByRole('button', { name: 'Weiter bearbeiten' }).click()

      const request = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(handover ? '/hand-over' : '/return'))
      await page.getByRole('button', { name: handover ? 'Übergabe speichern' : 'Rückgabe speichern' }).click()
      expect((await request).postDataJSON().newDamages).toMatchObject([{ zone: 'ROOF', note: 'Delle' }])
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(errors).toEqual([])
      await testInfo.attach(`order-loaner-${flow}-begun-damage-saved-de-390`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('an invoiced order without loaner shows no notice', async ({ page }, testInfo) => {
    await openOrder(page, { status: 'INVOICED', loaner: null })
    await expect(page.getByText('WO-2026-0006').first()).toBeVisible()
    await expect(page.getByTestId('order-open-loaner-notice')).toHaveCount(0)
    await testInfo.attach('order-no-loaner-no-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
