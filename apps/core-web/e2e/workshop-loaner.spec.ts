import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'

/** `datetime-local` value `days` from now at the given hour (never in the past, never fixed to a calendar date). */
function futureLocalInput(days: number, hour: number, minute = 0) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hour, minute, 0, 0)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

test.describe('Blueprint: Workshop Loaner Vehicles', () => {
  const mockFleet = [
    {
      id: 'loaner-1',
      siteId: 'site-1',
      vehicleId: 'veh-loaner-1',
      displayName: 'Golf Ersatz',
      status: 'AVAILABLE',
      dailyRateCents: null,
      insuranceNote: null,
      active: true,
      prepareAfterReturn: false,
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      vehicle: {
        id: 'veh-loaner-1',
        make: 'VW',
        model: 'Golf',
        year: 2021,
        plate: 'W-LOAN 1',
        vin: null,
      },
    },
  ]

  const mockBookings = {
    data: [
      {
        id: 'booking-1',
        loanerVehicleId: 'loaner-1',
        workshopOrderId: null,
        customerId: 'cust-pilot',
        plannedFrom: '2026-10-10T08:00:00.000Z',
        plannedTo: '2026-10-12T18:00:00.000Z',
        status: 'RESERVED',
        handedOverAt: null,
        returnedAt: null,
        odometerOut: null,
        odometerIn: null,
        fuelOut: null,
        fuelIn: null,
        driverLicenceChecked: false,
        licenceCheckedById: null,
        notes: null,
        createdAt: '2026-10-09T10:00:00.000Z',
        updatedAt: '2026-10-09T10:00:00.000Z',
        customer: {
          id: 'cust-pilot',
          firstName: 'Pilot',
          lastName: 'Customer',
          companyName: null,
        },
      },
    ],
  }

  let availabilityFree = true
  let knownDamages: Array<Record<string, unknown>> = []

  test.beforeEach(() => {
    availabilityFree = true
    knownDamages = []
  })

  async function mockBookingsList(page: Page, data: unknown[]) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    })
  }

  async function mockLastOdometer(page: Page, body: { odometer: number | null; recordedAt: string | null }) {
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/last-odometer'),
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
    )
  }

  async function setupLoanerRoutes(page: Page, notPickedUp: unknown[] = []) {
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/damages'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ atHandover: [], newAtReturn: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/protocol'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ terms: null, signatures: [], damageClaimDueOn: null, damageClaimRule: null }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0, page: 1, pageSize: 50 }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockFleet }),
      })
    })

    await mockLastOdometer(page, { odometer: null, recordedAt: null })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockBookings.data[0]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-fees'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/damages'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: knownDamages }),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/not-picked-up'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: notPickedUp }),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return-cost-preview'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            dailyRateCents: null,
            plannedDays: 2,
            actualDays: 2,
            lateDays: 0,
            suggestedCents: 0,
            fuelOut: 80,
            workshopOrderId: null,
            customerId: 'cust-pilot',
            orderInvoiced: false,
            splitInvoicingEnabled: false,
          }),
        })
      },
    )

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockBookings),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'),
      async (route) => {
        const url = new URL(route.request().url())
        const from = url.searchParams.get('from') ?? ''
        const to = url.searchParams.get('to') ?? ''
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            from,
            to,
            asOf: new Date().toISOString(),
            data: [{ vehicle: mockFleet[0], available: availabilityFree }],
          }),
        })
      },
    )
  }

  const costPreview = {
    dailyRateCents: 3900,
    plannedDays: 2,
    actualDays: 3,
    lateDays: 1,
    suggestedCents: 11700,
    fuelOut: 80,
    workshopOrderId: 'order-1',
    orderInvoiced: false,
    splitInvoicingEnabled: true,
    tankLiters: 45,
    fuelPriceCentsPerLiter: 180,
    fuelFlatFeeCents: 1000,
    nonTaxableAccountSet: true,
    nonTaxableKinds: ['FINE', 'DAMAGE'],
  }

  async function setupReturnRoutes(
    page: import('@playwright/test').Page,
    preview: Record<string, unknown>,
    onReturn: (body: Record<string, unknown>) => { status: number; body: unknown },
    otherBookings: unknown[] = [],
  ) {
    const handedOver = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
      handedOverAt: '2026-10-10T09:00:00.000Z',
    }
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [handedOver, ...otherBookings] }) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return-cost-preview'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview) })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return'),
      async (route) => {
        const result = onReturn(route.request().postDataJSON() as Record<string, unknown>)
        await route.fulfill({
          status: result.status,
          contentType: 'application/json',
          body: JSON.stringify(result.body),
        })
      },
    )
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Rückgabe', exact: true }).click()
    await page.getByLabel('Kilometerstand').fill('15100')
    await page.getByRole('radio', { name: '¼' }).click()
    await expect(page.getByTestId('loaner-cost-breakdown')).toBeVisible()
    return handedOver
  }

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`AUT-3999: WHEN a loan is overdue and a car was not picked up THEN both are called from the top without scrolling (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
      const withPhone = { ...mockBookings.data[0].customer, phone: '+43 664 1234567' }
      const loanerVehicle = { id: 'loaner-1', siteId: 'site-1', displayName: 'Golf Ersatz', vehicle: mockFleet[0].vehicle }
      const base = { ...mockBookings.data[0], customer: withPhone, loanerVehicle, contact: null }
      const overdue = { ...base, id: 'booking-over', status: 'HANDED_OVER', plannedFrom: daysAgo(4), plannedTo: daysAgo(2), handedOverAt: daysAgo(4) }
      const missed = { ...base, id: 'booking-missed', plannedFrom: daysAgo(1), plannedTo: daysAgo(-2) }

      await page.setViewportSize(viewport)
      await setupLoanerRoutes(page, [missed])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [overdue] }) }),
      )
      await page.goto('/workshop/loaner-vehicles')

      for (const testId of ['loaner-overdue-row', 'loaner-not-picked-up-row']) {
        const row = page.getByTestId(testId)
        await expect(row.getByText('W-LOAN 1 · VW Golf')).toBeInViewport()
        await expect(row.getByRole('link', { name: 'Anrufen: +43 664 1234567' })).toBeInViewport()
        await expect(row.getByRole('button', { name: 'Anruf vermerken' })).toBeVisible()
      }
      await testInfo.attach(`loaner-today-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      if (viewport.width === 390) {
        await page.getByTestId('loaner-overdue-row').getByRole('button', { name: 'Anruf vermerken' }).click()
        const dialog = page.getByRole('dialog', { name: 'Anruf vermerken' })
        await expect(dialog.getByRole('button', { name: 'Speichern' })).toBeInViewport()
        await testInfo.attach('loaner-contact-dialog-de-390', {
          body: await page.screenshot({ animations: 'disabled' }),
          contentType: 'image/png',
        })
      }
      expect(errors).toEqual([])
    })
  }

  test('AUT-3997: WHEN the Pickerl expired and the insurance has ended THEN the list shows both (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              ...mockFleet[0],
              pickerl: { dueMonth: '2024-01', latestValidUntil: '2024-05-31' },
              insuranceValidUntil: '2024-03-31',
            },
          ],
        }),
      }),
    )
    await page.goto('/workshop/loaner-vehicles')
    const card = page.getByTestId('loaner-insurance-card')
    await expect(card).toContainText('Versicherung abgelaufen 31.03.2024')
    await expect(page.getByText('Pickerl abgelaufen 01/2024').filter({ visible: true }).first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await testInfo.attach('loaner-due-dates-list-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('return shows the cost proposal by actual duration and sends it (de, desktop)', async ({ page }, testInfo) => {
    let returnBody: Record<string, unknown> | undefined
    const handedOver = await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    await expect(page.getByLabel('Betrag (€) inkl. USt')).toHaveValue('117,00')
    await expect(page.getByTestId('loaner-cost-breakdown')).toContainText('80 % → 25 %')
    // AUT-3986: rate and proposal are the amounts the invoice shows.
    await expect(page.getByTestId('loaner-cost-breakdown')).toContainText(/Tagessatz inkl\. USt\s*€\s*39,00/)
    await expect(page.getByTestId('loaner-cost-breakdown')).toContainText(/Vorschlag inkl\. USt\s*€\s*117,00/)
    await page.getByLabel('Betrag (€)').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-cost-proposal-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody?.odometerIn).toBe(15100)
    expect(returnBody).toMatchObject({ costBearer: 'CUSTOMER', fuelIn: 25 })
    expect(returnBody).not.toHaveProperty('feeCents')
    expect(handedOver.id).toBe('booking-1')
  })

  test('AUT-3993: WHEN the car comes back with a quarter tank THEN fuel is its own line with the calculation (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackErrors(page)
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    const fuel = page.getByTestId('loaner-fuel-row')
    // 80 % -> 25 % of 45 l = 24.75 l x 1.80 + 10.00.
    await expect(fuel).toContainText('24,75 l')
    await expect(fuel).toContainText('54,55')
    await page.getByRole('button', { name: '+ Maut' }).click()
    await page.getByLabel('Maut', { exact: true }).fill('9,50')
    await fuel.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-fuel-line-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody?.charges).toEqual([{ kind: 'FUEL' }, { kind: 'TOLL', amountCents: 950 }])
    expect(problems).toEqual([])
  })

  test('AUT-3993: WHEN a fine arrives after the return THEN it can be added to the returned loan (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const returned = { ...mockBookings.data[0], status: 'RETURNED', returnedAt: '2026-10-12T18:00:00.000Z' }
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [returned] }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return-cost-preview'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(costPreview) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/charges'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Kosten nachtragen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Kosten nachtragen' })
    await dialog.getByRole('button', { name: '+ Strafe' }).click()
    await expect(dialog.getByLabel('Bescheid *')).toBeVisible()
    await testInfo.attach('loaner-add-charges-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-3986: return dialog names rate, proposal and amount as incl. VAT (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackErrors(page)
    await setupReturnRoutes(page, costPreview, () => ({ status: 201, body: mockBookings.data[0] }))
    const breakdown = page.getByTestId('loaner-cost-breakdown')
    await expect(breakdown).toContainText(/Vorschlag inkl\. USt\s*€\s*117,00/)
    const amount = page.getByLabel('Betrag (€) inkl. USt')
    await expect(amount).toHaveValue('117,00')
    await amount.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-incl-vat-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('AUT-2522: WHEN the return dialog is open without split invoicing THEN "Kunde" shows once as the cost bearer (de, 1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await setupReturnRoutes(page, { ...costPreview, splitInvoicingEnabled: false }, () => ({ status: 201, body: mockBookings.data[0] }))
    const bearer = page.locator('#return-cost-bearer')
    await expect(bearer).toHaveCount(1)
    await expect(bearer).toHaveText('Kunde')
    await expect(page.getByRole('combobox', { name: 'Kostenträger' })).toHaveCount(0)
    await bearer.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-bearer-once-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2352: return amount 1.250 is sent as 1.250,00 EUR and a malformed amount is flagged at the field (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 0)
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    const amount = page.getByLabel('Betrag (€)')
    await amount.fill('1.2.50')
    await expect(page.getByRole('alert').filter({ hasText: 'Ungültiger Kostenbetrag' })).toBeVisible()
    await page.locator('#return-cost-amount-error').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-amount-invalid-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await amount.fill('1.250')
    await page.getByLabel('Grund').fill('Pauschale')
    await expect(page.getByRole('alert').filter({ hasText: 'Ungültiger Kostenbetrag' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody?.feeCents).toBe(125000)
    expect(problems).toEqual([])
  })

  test('AUT-3979: "125.000" at the return is shown grouped and sent as 125000 (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 0)
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    const odometer = page.getByLabel('Kilometerstand')
    await odometer.fill('125.000')
    await odometer.blur()
    await expect(odometer).toHaveValue('125.000')
    await expect(page.getByTestId('loaner-return-diff')).toContainText('110.000 km')
    // Implausible for 3 days, so the dialog asks before saving (AUT-3978).
    await page.getByRole('checkbox', { name: /110\.000 km in 3 Tagen/ }).check()
    await odometer.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-km-grouped-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody).toMatchObject({ odometerIn: 125000, confirmOdometerJump: true })
    expect(problems).toEqual([])
  })

  test('AUT-2352: a return km below the hand-over reading shows 15.000 at the km field (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    await setupReturnRoutes(page, costPreview, () => ({
      status: 400,
      body: { statusCode: 400, code: 'LOANER_ODOMETER_IN_INVALID', params: { minOdometer: '15000' } },
    }))
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    const error = page.locator('#return-odometer-error')
    await expect(error).toContainText('mindestens 15.000')
    await expect(page.getByLabel('Kilometerstand')).toHaveAttribute('aria-invalid', 'true')
    await error.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-km-server-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('AUT-2018: return names the next reservation and the preparation step (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    const tomorrow = new Date(Date.now() + 86_400_000)
    const dayAfter = new Date(Date.now() + 2 * 86_400_000)
    const nextReservation = {
      ...mockBookings.data[0],
      id: 'booking-next',
      customerId: 'cust-mustermann',
      customer: { id: 'cust-mustermann', firstName: 'Max', lastName: 'Mustermann' },
      plannedFrom: tomorrow.toISOString(),
      plannedTo: dayAfter.toISOString(),
      status: 'RESERVED',
    }
    await setupReturnRoutes(
      page,
      costPreview,
      () => ({
        status: 201,
        body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED', vehicleStatus: 'PREPARATION' },
      }),
      [nextReservation],
    )
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    const toast = await expectMountedToast(page, 'Rückgabe protokolliert')
    await expect(toast).toContainText('Max Mustermann')
    await expect(toast).toContainText('Aufbereiten')
    await attachToastShots(page, testInfo, toast, 'loaner-return-next-reservation-preparation-de-375')
    expect(problems).toEqual([])
  })

  test('AUT-2018: return without reservation or preparation shows only the confirmation (empty state, de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupReturnRoutes(page, costPreview, () => ({
      status: 201,
      body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED', vehicleStatus: 'AVAILABLE' },
    }))
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    const toast = await expectMountedToast(page, 'Rückgabe protokolliert')
    await expect(toast).not.toContainText('Nächste Übergabe')
    await expect(toast).not.toContainText('Aufbereiten')
    await attachToastShots(page, testInfo, toast, 'loaner-return-plain-confirmation-de-375')
  })

  const PIXEL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
  const knownScratch = {
    id: 'damage-1',
    loanerVehicleId: 'loaner-1',
    bookingId: 'booking-0',
    phase: 'RETURN',
    zone: 'REAR_RIGHT',
    note: 'Kratzer Stoßstange hinten rechts',
    hasPhoto: false,
    createdAt: '2026-12-01T08:00:00.000Z',
  }

  test('AUT-2014: hand-over shows the known damage and needs its confirmation (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    knownDamages = [knownScratch]
    let handOverBody: Record<string, unknown> | undefined
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
      handOverBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await expect(page.getByTestId('loaner-damage-known')).toContainText('Kratzer Stoßstange hinten rechts')
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    await expect(page.getByText('Bekannte Schäden bestätigen')).toBeVisible()
    expect(handOverBody).toBeUndefined()
    await page.getByTestId('loaner-damage-section').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-handover-known-damage-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByLabel('Bekannte Schäden geprüft').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    await expect.poll(() => handOverBody?.odometerOut).toBe(15000)
    expect(problems).toEqual([])
  })

  test('AUT-3990: WHEN another driver takes the car abroad THEN name, address and "no expiry" are sent (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page)
    let handOverBody: Record<string, unknown> | undefined
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
      handOverBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    const dialog = page.getByRole('dialog')
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Fahrer ist der Kunde').uncheck()
    await dialog.getByLabel('Name', { exact: true }).fill('Anna Beispiel')
    await dialog.getByLabel('Straße').fill('Ringstraße 1')
    await dialog.getByLabel('PLZ').fill('1010')
    await dialog.getByLabel('Ort', { exact: true }).fill('Wien')
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByLabel('Auslandsfahrt erlaubt').check()
    await page.getByLabel('Länder').fill('Kroatien')
    await page.getByRole('group', { name: 'Fahrer' }).scrollIntoViewIfNeeded()
    const overflow = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await testInfo.attach('loaner-handover-drivers-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    await expect.poll(() => handOverBody?.abroadCountries).toBe('Kroatien')
    expect(handOverBody?.drivers).toEqual([
      { name: 'Anna Beispiel', addressStreet: 'Ringstraße 1', addressZip: '1010', addressCity: 'Wien', licenceNoExpiry: true },
    ])
    expect(problems).toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`AUT-2526: WHEN km and fuel are filled in the hand-over THEN the "fehlt" lines are gone at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const problems = trackBrowserErrors(page, 400)
      await setupLoanerRoutes(page)
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Übergabe' }).click()
      await page.getByLabel('Kilometerstand').fill('')
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByText('Kilometerstand fehlt')).toBeVisible()
      await expect(page.getByText('Tankfüllung fehlt')).toBeVisible()
      await testInfo.attach(`loaner-handover-missing-lines-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByLabel('Kilometerstand').fill('15000')
      await page.getByRole('radio', { name: '¾' }).click()
      await expect(page.getByText('Kilometerstand fehlt')).toHaveCount(0)
      await expect(page.getByText('Tankfüllung fehlt')).toHaveCount(0)
      await testInfo.attach(`loaner-handover-missing-lines-gone-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test.describe('AUT-2019: early hand-over', () => {
    async function openEarlyHandOver(page: Page, handOver: (body: Record<string, unknown>) => { status: number; body: unknown }) {
      const plannedFrom = new Date(Date.now() + 24 * 3_600_000).toISOString()
      const plannedTo = new Date(Date.now() + 34 * 3_600_000).toISOString()
      const early = { ...mockBookings.data[0], plannedFrom, plannedTo }
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [early] }) })
      })
      const bodies: Record<string, unknown>[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>
        bodies.push(body)
        const result = handOver(body)
        await route.fulfill({ status: result.status, contentType: 'application/json', body: JSON.stringify(result.body) })
      })
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Übergabe' }).click()
      await page.getByLabel('Kilometerstand').fill('15000')
      await page.getByRole('radio', { name: '¾' }).click()
      await page.getByLabel('Führerschein geprüft').check()
      await page.getByLabel('Ohne Ablaufdatum').check()
      return bodies
    }

    test('hand-over of tomorrow\'s reservation needs the confirmation and then moves the start (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const problems = trackBrowserErrors(page, 400)
      const bodies = await openEarlyHandOver(page, () => ({ status: 201, body: { ...mockBookings.data[0], status: 'HANDED_OVER' } }))

      await expect(page.getByTestId('handover-early-confirm')).toContainText('Beginn auf jetzt setzen')
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByText('Bitte bestätigen: Beginn wird auf jetzt gesetzt')).toBeVisible()
      expect(bodies).toHaveLength(0)
      await testInfo.attach('loaner-early-handover-confirm-required-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByLabel(/Beginn auf jetzt setzen/).check()
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect.poll(() => bodies[0]?.confirmEarlyHandover).toBe(true)
      expect(problems).toEqual([])
    })

    test('an overlap caused by the earlier start is reported (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await openEarlyHandOver(page, () => ({
        status: 409,
        body: { code: 'LOANER_BOOKING_OVERLAP', message: 'overlap', bookedFrom: '10.10.2026 10:00', bookedTo: '10.10.2026 18:00' },
      }))

      await page.getByLabel(/Beginn auf jetzt setzen/).check()
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      const toast = await expectMountedToast(page, 'Der Wagen ist von 10.10.2026 10:00 bis 10.10.2026 18:00 bereits gebucht.')
      await attachToastShots(page, testInfo, toast, 'loaner-early-handover-overlap-de-375')
    })
  })

  test('AUT-2013: hand-over fuel is picked by tap in eighths with 44px targets (de, tablet touch)', async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true })
    const page = await context.newPage()
    const problems = trackBrowserErrors(page, 400)
    let handOverBody: Record<string, unknown> | undefined
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
      handOverBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).tap()
    await page.getByLabel('Kilometerstand').fill('15000')
    const radios = page.getByRole('radiogroup', { name: 'Tankfüllung' }).getByRole('radio')
    await expect(radios).toHaveCount(9)
    for (const box of await Promise.all((await radios.all()).map((radio) => radio.boundingBox()))) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
    }
    await page.getByRole('radio', { name: '¾' }).tap()
    await expect(page.getByRole('radio', { name: '¾' })).toBeChecked()
    await expect(page.getByText('75 %')).toBeVisible()
    await testInfo.attach('loaner-handover-fuel-three-quarters-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).tap()
    await expect.poll(() => handOverBody?.fuelOut).toBe(75)
    expect(problems).toEqual([])
    await context.close()
  })

  test('AUT-2013: hand-over without a fuel pick shows the error (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    await expect(page.getByText('Tankfüllung fehlt')).toBeVisible()
    await page.getByRole('radiogroup', { name: 'Tankfüllung' }).scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-handover-fuel-missing-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2013: return prefills the hand-over fuel (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const handedOver = { ...mockBookings.data[0], status: 'HANDED_OVER', odometerOut: 15000, fuelOut: 75, driverLicenceChecked: true }
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return-cost-preview'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...costPreview, fuelOut: 75 }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [handedOver] }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Rückgabe', exact: true }).click()
    await expect(page.getByRole('radio', { name: '¾' }).last()).toBeChecked()
    await page.getByRole('radiogroup', { name: 'Tankfüllung' }).scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-fuel-prefilled-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2014: hand-over of a vehicle without known damage shows the empty state (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await expect(page.getByTestId('loaner-damage-empty')).toHaveText('Keine bekannten Schäden')
    await page.getByTestId('loaner-damage-section').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-handover-no-known-damage-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2014: return with new damage and photo offers follow-ups, the next hand-over shows it (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      knownDamages = [{ ...knownScratch, id: 'damage-2', bookingId: 'booking-1', note: 'Kratzer Stoßstange' }]
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED', newDamageCount: 1 } }
    })
    let maintenanceBody: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1'), async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback()
        return
      }
      maintenanceBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...mockFleet[0], status: 'MAINTENANCE' }) })
    })
    await page.getByRole('button', { name: 'Hinten rechts' }).click()
    await page.getByLabel('Beschreibung').fill('Kratzer Stoßstange')
    await page.getByTestId('loaner-damage-photo-input').setInputFiles({ name: 'schaden.png', mimeType: 'image/png', buffer: PIXEL_PNG })
    await expect(page.getByTestId('loaner-damage-add').getByRole('img', { name: 'Schadensfoto' })).toBeVisible()
    await page.getByRole('button', { name: 'Schaden hinzufügen' }).click()
    await expect(page.getByTestId('loaner-damage-drafts')).toContainText('Kratzer Stoßstange')
    await page.getByTestId('loaner-damage-drafts').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-new-damage-photo-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByTestId('loaner-damage-followup')).toBeVisible()
    expect(returnBody?.newDamages).toEqual([
      { zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange', photoDataUrl: expect.stringMatching(/^data:image\/jpeg;base64,/) },
    ])
    await testInfo.attach('loaner-return-damage-followup-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Wagen in Werkstatt' }).click()
    await expect.poll(() => maintenanceBody).toEqual({ status: 'MAINTENANCE' })
    expect(problems).toEqual([])

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockBookings) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await expect(page.getByTestId('loaner-damage-known')).toContainText('Kratzer Stoßstange')
    await page.getByTestId('loaner-damage-section').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-next-handover-shows-new-damage-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2014: the return dialog lists the known damage of the vehicle (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    knownDamages = [knownScratch]
    await setupReturnRoutes(page, costPreview, () => ({ status: 201, body: {} }))
    await expect(page.getByTestId('loaner-damage-known')).toContainText('Kratzer Stoßstange hinten rechts')
    await page.getByTestId('loaner-damage-section').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-known-damage-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('AUT-2014 AUT-3996: WHEN a damage order is opened THEN the cost bearer is chosen first, the car goes to the workshop and the order opens (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    await setupReturnRoutes(page, costPreview, () => ({
      status: 201,
      body: { ...mockBookings.data[0], status: 'RETURNED', customerId: 'cust-pilot', newDamageCount: 1 },
    }))
    let orderBody: Record<string, unknown> | undefined
    let link: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/damage-order'), async (route) => {
      link = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ updated: 1 }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      orderBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'order-77' }) })
    })
    await page.getByRole('button', { name: 'Hinten rechts' }).click()
    await page.getByLabel('Beschreibung').fill('Kratzer Stoßstange')
    await page.getByRole('button', { name: 'Schaden hinzufügen' }).click()
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    const followUp = page.getByTestId('loaner-damage-followup')
    const create = followUp.getByRole('button', { name: 'Schadensauftrag anlegen' })
    await expect(create).toBeDisabled()
    await expect(followUp.getByTestId('disabled-reason')).toHaveText('Kostenträger wählen')
    await testInfo.attach('loaner-damage-order-cost-bearer-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
    await followUp.getByRole('radio', { name: 'Versicherung' }).click()
    await create.click()
    await expect.poll(() => orderBody).toEqual({
      vehicleId: 'veh-loaner-1',
      customerId: 'cust-pilot',
      odometer: 15100,
      fuelLevel: 25,
      reportedIssue: 'Kostenträger: Versicherung\nHinten rechts: Kratzer Stoßstange',
    })
    await expect.poll(() => link).toEqual({ bookingId: 'booking-1', orderId: 'order-77', costBearer: 'INSURANCE' })
    await expect(page).toHaveURL(/\/workshop\/orders\/order-77$/)
  })

  async function openHandOver(page: Page, width: number) {
    await page.setViewportSize({ width, height: 844 })
    const sent: Array<Record<string, unknown>> = []
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
      sent.push(route.request().postDataJSON() as Record<string, unknown>)
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    return sent
  }

  async function openReturn(page: Page, width: number) {
    await page.setViewportSize({ width, height: 900 })
    const sent: Array<Record<string, unknown>> = []
    await setupReturnRoutes(page, costPreview, (body) => {
      sent.push(body)
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    return sent
  }

  async function addPhoto(page: Page) {
    await page.getByTestId('loaner-damage-photo-input').setInputFiles({ name: 'schaden.png', mimeType: 'image/png', buffer: PIXEL_PNG })
    await expect(page.getByTestId('loaner-damage-add').getByRole('img', { name: 'Schadensfoto' })).toBeVisible()
  }

  async function attachShot(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
  }

  for (const width of [390, 1440]) {
    test(`AUT-3980: WHEN a begun damage with photo is not added THEN hand-over saves it (de, ${width}px)`, async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 400)
      const sent = await openHandOver(page, width)
      await page.getByRole('button', { name: 'Dach' }).click()
      await page.getByLabel('Beschreibung').fill('Delle')
      await addPhoto(page)
      await page.getByTestId('loaner-damage-add').scrollIntoViewIfNeeded()
      await attachShot(page, testInfo, `loaner-handover-begun-damage-de-${width}`)
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(sent[0]?.newDamages).toMatchObject([{ zone: 'ROOF', note: 'Delle' }])
      expect((sent[0]?.newDamages as Array<{ photoDataUrl: string }>)[0].photoDataUrl).toContain('data:image/jpeg')
      await attachShot(page, testInfo, `loaner-handover-begun-damage-saved-de-${width}`)
      expect(problems).toEqual([])
    })

    test(`AUT-3980: WHEN a begun damage with photo is not added THEN return saves it (de, ${width}px)`, async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 400)
      const sent = await openReturn(page, width)
      await page.getByRole('button', { name: 'Heck', exact: true }).click()
      await page.getByLabel('Beschreibung').fill('Kratzer')
      await addPhoto(page)
      await page.getByTestId('loaner-damage-add').scrollIntoViewIfNeeded()
      await attachShot(page, testInfo, `loaner-return-begun-damage-de-${width}`)
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(sent[0]?.newDamages).toMatchObject([{ zone: 'REAR', note: 'Kratzer' }])
      await attachShot(page, testInfo, `loaner-return-begun-damage-saved-de-${width}`)
      expect(problems).toEqual([])
    })

    test(`AUT-3980: WHEN only a photo is entered THEN hand-over is blocked at the field until it is discarded (de, ${width}px)`, async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 400)
      const sent = await openHandOver(page, width)
      await addPhoto(page)
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByText('Position wählen')).toBeInViewport()
      await expect(page.getByRole('button', { name: 'Vorne links' })).toBeFocused()
      expect(sent).toEqual([])
      await attachShot(page, testInfo, `loaner-handover-damage-blocked-de-${width}`)
      const clear = page.getByRole('button', { name: 'Eingabe verwerfen' })
      await expect.poll(async () => Math.round((await clear.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await clear.click()
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(sent[0]).not.toHaveProperty('newDamages')
      expect(problems).toEqual([])
    })

    test(`AUT-3980: WHEN a damage has a position only THEN return is blocked at the description (de, ${width}px)`, async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 400)
      const sent = await openReturn(page, width)
      await page.getByRole('button', { name: 'Dach' }).click()
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      await expect(page.getByText('Beschreibung eingeben')).toBeInViewport()
      await expect(page.getByLabel('Beschreibung')).toBeFocused()
      expect(sent).toEqual([])
      await attachShot(page, testInfo, `loaner-return-damage-blocked-de-${width}`)
      expect(problems).toEqual([])
    })

    test(`AUT-3980: WHEN entries exist THEN outside click and Escape ask before the return is discarded (de, ${width}px)`, async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 400)
      await openReturn(page, width)
      await page.getByRole('button', { name: 'Dach' }).click()
      await page.getByLabel('Beschreibung').fill('Delle')
      await page.getByRole('button', { name: 'Schaden hinzufügen' }).click()
      const prompt = page.getByRole('alertdialog')

      await page.mouse.click(2, 2)
      await expect(prompt).toContainText('Eingaben verwerfen?')
      await attachShot(page, testInfo, `loaner-return-discard-prompt-de-${width}`)
      await prompt.getByRole('button', { name: 'Weiter bearbeiten' }).click()
      await expect(prompt).toBeHidden()

      await page.keyboard.press('Escape')
      await prompt.getByRole('button', { name: 'Weiter bearbeiten' }).click()
      await expect(page.getByLabel('Kilometerstand')).toHaveValue('15.100')
      await expect(page.getByTestId('loaner-damage-drafts')).toContainText('Delle')
      await attachShot(page, testInfo, `loaner-return-entries-kept-de-${width}`)

      await page.keyboard.press('Escape')
      await prompt.getByRole('button', { name: 'Verwerfen' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(problems).toEqual([])
    })

    test(`AUT-3980: WHEN nothing is entered THEN hand-over closes on Escape, else it asks (de, ${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 })
      const problems = trackBrowserErrors(page, 400)
      await setupLoanerRoutes(page)
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Übergabe' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await attachShot(page, testInfo, `loaner-handover-untouched-closed-de-${width}`)

      await page.getByRole('button', { name: 'Übergabe' }).click()
      await page.getByRole('radio', { name: '¾' }).click()
      await page.mouse.click(2, 2)
      await expect(page.getByRole('alertdialog')).toContainText('Eingaben verwerfen?')
      await attachShot(page, testInfo, `loaner-handover-discard-prompt-de-${width}`)
      expect(problems).toEqual([])
    })
  }

  test('AUT-2014: a damage without position or description is rejected (error state, de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupReturnRoutes(page, costPreview, () => ({ status: 201, body: {} }))
    await page.getByRole('button', { name: 'Schaden hinzufügen' }).click()
    await expect(page.getByText('Position wählen')).toBeVisible()
    await page.getByRole('button', { name: 'Dach' }).click()
    await page.getByRole('button', { name: 'Schaden hinzufügen' }).click()
    await expect(page.getByText('Beschreibung eingeben')).toBeVisible()
    await testInfo.attach('loaner-damage-incomplete-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('return dialog shows hand-over values, differences and rejects lower km (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    const summary = page.getByTestId('loaner-handover-summary')
    await expect(summary).toContainText('15.000 km · 80 % · keine Schäden')
    await expect(page.getByTestId('loaner-return-diff')).toContainText('Gefahren: 100 km')
    await expect(page.getByTestId('loaner-return-diff')).toContainText('Verspätung: 1 Tag(e)')
    await expect(page.getByText('Tank 55 % weniger')).toBeVisible()
    await page.getByLabel('Schäden / Notizen (Rückgabe)').fill('Kratzer Stoßstange')
    await expect(page.getByText('Neuer Schaden: Text weicht von der Ausgabe ab')).toBeVisible()
    await summary.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-handover-diff-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByLabel('Kilometerstand').fill('14000')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByText('Kleiner als der Stand bei Ausgabe')).toBeVisible()
    expect(returnBody).toBeUndefined()
    await page.getByLabel('Kilometerstand').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-km-below-out-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('return cost 0 needs a reason and goodwill is sent (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'NOT_CHARGED' } }
    })
    await page.getByLabel('Betrag (€)').fill('0')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByText('Grund für abweichende Kosten angeben').first()).toBeVisible()
    expect(returnBody).toBeUndefined()
    await page.getByLabel('Grund').fill('Kulanz Pilotkunde')
    const target = await page.getByLabel('Grund').boundingBox()
    expect(target?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('loaner-return-cost-zero-reason-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody?.feeReason).toBe('Kulanz Pilotkunde')
    expect(returnBody).toMatchObject({ feeCents: 0 })
  })

  test('return without linked order says where the cost goes (empty state)', async ({ page }, testInfo) => {
    await setupReturnRoutes(page, { ...costPreview, workshopOrderId: null, dailyRateCents: null, suggestedCents: 0 }, () => ({
      status: 201,
      body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'NO_ORDER' },
    }))
    await expect(page.getByText('Kein Auftrag: Betrag kommt auf „Noch zu verrechnen“.')).toBeVisible()
    await expect(page.getByTestId('loaner-cost-breakdown')).toContainText('Kein Tagessatz')
    await testInfo.attach('loaner-return-cost-no-order-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('return failure keeps the dialog open (error state)', async ({ page }, testInfo) => {
    await setupReturnRoutes(page, costPreview, () => ({
      status: 400,
      body: { code: 'LOANER_FEE_REASON_REQUIRED', message: 'A reason is required.' },
    }))
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByRole('heading', { name: 'Rückgabe protokollieren' })).toBeVisible()
    await expect(page.getByText('Für geänderte oder nicht an den Kunden verrechnete Leihkosten ist ein Grund erforderlich.')).toBeVisible()
    await testInfo.attach('loaner-return-cost-error-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2009: SALES without loaner restriction sees the booking actions (de, desktop)', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockFleet.map((vehicle) => ({ ...vehicle, dailyRateCents: 3900 })) }),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await expect(page.getByRole('button', { name: 'Buchung' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ersatzfahrzeug', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Tagessatz inkl. USt' })).toHaveValue('39,00')
    await expect(page.getByRole('columnheader', { name: 'Tagessatz inkl. USt' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Tagessatz' }).scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-sales-write-actions-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2009: read-only permissions hide booking, add vehicle and daily rate (de, 375px)', async ({ page }, testInfo) => {
    await page.addInitScript(() =>
      window.localStorage.setItem(
        'e2e-permissions-override',
        JSON.stringify(['loaner.vehicle.read', 'loaner.booking.read', 'loaner.vehicle.availability.read']),
      ),
    )
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await expect(page.getByText('Golf Ersatz').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Buchung' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Ersatzfahrzeug', exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Tagessatz' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Stornieren' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Rückgabe korrigieren' })).toHaveCount(0)
    await testInfo.attach('loaner-read-only-no-write-actions-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2021: the customer combobox in the new booking dialog is named "Kunde" (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'cust-pilot', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer' }],
          total: 1,
          page: 1,
          pageSize: 10,
        }),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Buchung' }).click()
    const dialog = page.getByRole('dialog')
    const combobox = dialog.getByRole('combobox', { name: /Kunde/ })
    await expect(combobox).toBeVisible()
    // Linked label "Kunde" + button text "Kunde wählen…": the button text alone would not start with "Kunde Kunde".
    await expect(combobox).toHaveAccessibleName(/^Kunde\s+Kunde wählen/)
    await expect(combobox).toHaveAttribute('aria-labelledby', /loaner-booking-customer-label/)
    await combobox.click()
    await expect(page.getByRole('listbox', { name: 'Suggestions' }).getByText('Pilot Customer')).toBeVisible()
    expect(problems).toEqual([])
    await testInfo.attach('loaner-booking-customer-combobox-named-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  /** Collects browser errors so a test can assert nothing beyond the intended mocked 4xx appeared. */
  function trackBrowserErrors(page: Page, intendedStatus: number) {
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      if (text.includes('Failed to load resource') && text.includes(`status of ${intendedStatus}`)) return
      problems.push(`console: ${text}`)
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
    return problems
  }

  async function expectMountedToast(page: Page, text: string) {
    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: text })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-front', 'true')
    return toast
  }

  async function attachToastShots(
    page: Page,
    testInfo: import('@playwright/test').TestInfo,
    toast: import('@playwright/test').Locator,
    name: string,
  ) {
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
    await testInfo.attach(`${name}-toast`, { body: await toast.screenshot(), contentType: 'image/png' })
  }

  test('renders fleet rows as cards at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')

    await expect(page.locator('[data-table-list="true"]')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)

    const row = page.locator('[data-table-row="true"]').first()
    await expect(row.getByText('Golf Ersatz', { exact: true })).toBeVisible()
    await expect(row.getByText('2021 VW Golf · W-LOAN 1', { exact: true })).toBeVisible()
    await expect(row.getByText('Verfügbar', { exact: true })).toBeVisible()
  })

  test('AUT-2017: clicking a vehicle writes ?vehicle=, marks the row and survives reload and back (de, tablet 768)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 0)
    await page.setViewportSize({ width: 768, height: 1024 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')

    const row = page.locator('[data-table-row="true"]', { hasText: 'Golf Ersatz' })
    await expect(row).toHaveAttribute('aria-selected', 'false')
    await row.click()
    await expect(page).toHaveURL(/[?&]vehicle=loaner-1(&|$)/)
    await expect(row).toHaveAttribute('aria-selected', 'true')
    const card = page.getByRole('heading', { name: /Golf Ersatz/ }).last()
    await expect(card).toBeInViewport()
    await testInfo.attach('loaner-vehicle-selected-url-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.reload()
    await expect(page).toHaveURL(/vehicle=loaner-1/)
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await expect(card).toBeInViewport()
    await testInfo.attach('loaner-vehicle-selected-reload-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await row.click()
    await expect(page).not.toHaveURL(/vehicle=/)
    await expect(row).toHaveAttribute('aria-selected', 'false')
    expect(problems).toEqual([])
  })

  test('AUT-2017: back from another page restores the selected vehicle (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')
    await page.locator('[data-table-row="true"]', { hasText: 'Golf Ersatz' }).getByRole('button').first().click()
    await expect(page).toHaveURL(/vehicle=loaner-1/)
    await page.goto('/')
    await page.goBack()
    await expect(page).toHaveURL(/vehicle=loaner-1/)
    const row = page.locator('[data-table-row="true"]', { hasText: 'Golf Ersatz' })
    await expect(row).toHaveAttribute('aria-current', 'true')
    await expect(page.getByRole('heading', { name: /Golf Ersatz/ }).last()).toBeInViewport()
    await testInfo.attach('loaner-vehicle-selected-back-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-/
  const linkedBooking = {
    ...mockBookings.data[0],
    workshopOrderId: '07ebb956-4410-402d-afdf-4e6f77b33018',
    workshopOrder: { id: '07ebb956-4410-402d-afdf-4e6f77b33018', orderNumber: 'WO-2026-0006' },
    loanerVehicle: { id: 'loaner-1', displayName: 'Golf Ersatz', siteId: 'site-1' },
  }

  test('AUT-2020: opening the page loads current bookings only, no order list; older load on request (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 0)
    await setupLoanerRoutes(page)
    const requested: URL[] = []
    const returned = { ...mockBookings.data[0], id: 'booking-old', status: 'RETURNED', notes: 'Alt-Buchung' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const url = new URL(route.request().url())
      requested.push(url)
      const history = url.searchParams.has('limit')
      const body = history ? { data: [mockBookings.data[0], returned], nextCursor: null } : { data: mockBookings.data }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    const orderRequests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/api/workshop/orders')) orderRequests.push(request.url())
    })

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    const olderButton = page.getByRole('button', { name: 'Weitere laden' })
    await expect(olderButton).toBeVisible()
    expect(requested.length).toBeGreaterThan(0)
    for (const url of requested) {
      expect(url.searchParams.get('status')).toBe('RESERVED,HANDED_OVER')
      expect(url.searchParams.has('cursor')).toBe(false)
    }
    expect(orderRequests).toEqual([])
    await olderButton.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-bookings-current-only-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await olderButton.click()
    await expect(page.getByText('Alt-Buchung')).toBeVisible()
    const history = requested.find((url) => url.searchParams.has('limit'))
    expect(history?.searchParams.get('loanerVehicleId')).toBe('loaner-1')
    expect(history?.searchParams.has('status')).toBe(false)
    await page.getByText('Alt-Buchung').scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-bookings-older-loaded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: 'Buchung', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(orderRequests).toEqual([])
    expect(problems).toEqual([])
  })

  test('booking list shows the order number as link without UUID (de, desktop)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 0)
    await setupLoanerRoutes(page)
    await mockBookingsList(page, [linkedBooking])
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    const link = page.getByRole('link', { name: 'WO-2026-0006' })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', '/workshop/orders/07ebb956-4410-402d-afdf-4e6f77b33018')
    expect(await page.locator('main').innerText()).not.toMatch(UUID_PATTERN)
    const row = page.locator('li').filter({ hasText: 'Pilot Customer' })
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-booking-order-link-de-desktop', {
      body: await row.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('booking list order link is a 44px target at 375px (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await mockBookingsList(page, [linkedBooking])
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    const link = page.getByRole('link', { name: 'WO-2026-0006' })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    const row = page.locator('li').filter({ hasText: 'Pilot Customer' })
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-booking-order-link-de-375', {
      body: await row.screenshot(),
      contentType: 'image/png',
    })
  })

  test('booking without order shows no order line (empty state)', async ({ page }, testInfo) => {
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    await expect(page.getByText('Pilot Customer')).toBeVisible()
    await expect(page.getByText('Werkstattauftrag:')).toHaveCount(0)
    const row = page.locator('li').filter({ hasText: 'Pilot Customer' })
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-booking-no-order-de-desktop', {
      body: await row.screenshot(),
      contentType: 'image/png',
    })
  })

  test('protocol shows order link, vehicle and customer instead of UUIDs (de)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 0)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(linkedBooking) }),
    )
    await page.goto('/workshop/loaner-bookings/booking-1/print')

    await expect(page.getByRole('link', { name: 'WO-2026-0006' })).toBeVisible()
    await expect(page.getByText('Golf Ersatz · Pilot Customer')).toBeVisible()
    await expect(page).toHaveTitle(/^Golf Ersatz · Pilot Customer/)
    expect(await page.locator('body').innerText()).not.toMatch(UUID_PATTERN)
    expect(await page.title()).not.toMatch(UUID_PATTERN)
    await testInfo.attach('loaner-protocol-order-link-de-desktop', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('protocol prints without app shell on one A4 page (de)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 0)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(linkedBooking) }),
    )
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.goto('/workshop/loaner-bookings/booking-1/print')
    await expect(page.getByRole('link', { name: 'WO-2026-0006' })).toBeVisible()

    await page.emulateMedia({ media: 'print' })

    await expect(page.getByRole('navigation')).toBeHidden()
    await expect(page.getByRole('banner')).toBeHidden()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Drucken' })).toBeHidden()
    const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1)
    await testInfo.attach('loaner-protocol-print-a4-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('protocol order link is a 44px target at 375px (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(linkedBooking) }),
    )
    await page.goto('/workshop/loaner-bookings/booking-1/print')

    const link = page.getByRole('link', { name: 'WO-2026-0006' })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await link.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-protocol-order-link-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('return with empty km and fuel shows field errors', async ({ page }, testInfo) => {
    let requests = 0
    const problems = trackErrors(page)
    const handedOver = { ...mockBookings.data[0], status: 'HANDED_OVER', odometerOut: 15000, fuelOut: null, driverLicenceChecked: true }
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [handedOver] }) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return'),
      async (route) => {
        requests += 1
        await route.fallback()
      },
    )
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Rückgabe', exact: true }).click()
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect(page.getByText('Kilometerstand fehlt')).toBeVisible()
    await expect(page.getByText('Tankfüllung fehlt')).toBeVisible()
    expect(requests).toBe(0)
    expect(problems).toEqual([])
    await testInfo.attach('loaner-return-empty-fields-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('not picked up card keeps its actions usable at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page, mockBookings.data)
    await page.goto('/workshop/loaner-vehicles')

    const noShow = page.getByRole('button', { name: 'Nicht erschienen' })
    await expect(noShow).toBeVisible()
    await noShow.scrollIntoViewIfNeeded()
    const box = await noShow.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('not-picked-up-card-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('no-show asks for confirmation, then posts the no-show and the reservation disappears', async ({
    page,
  }, testInfo) => {
    let noShowCalls = 0
    const errors = trackErrors(page)
    await setupLoanerRoutes(page, mockBookings.data)
    // Later routes win: the list is empty once the no-show was recorded.
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/not-picked-up'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: noShowCalls > 0 ? [] : mockBookings.data }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/no-show'),
      async (route) => {
        noShowCalls += 1
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ ...mockBookings.data[0], status: 'NO_SHOW' }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles')
    await page.getByRole('button', { name: 'Nicht erschienen' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Als nicht erschienen markieren?')
    expect(noShowCalls).toBe(0)
    await testInfo.attach('no-show-confirm-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: 'Nicht erschienen' }).click()

    await expect.poll(() => noShowCalls).toBe(1)
    await expect(page.getByText('Nicht abgeholt', { exact: true })).toHaveCount(0)
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Nicht erschienen erfasst' })
    await expect(toast).toBeVisible()
    await expect(toast).toBeInViewport({ ratio: 1 })
    expect(errors).toEqual([])
    await testInfo.attach('no-show-recorded-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2350: a reservation for tomorrow offers cancel but no no-show in the timeline (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const plannedFrom = new Date(Date.now() + 24 * 3_600_000).toISOString()
    const plannedTo = new Date(Date.now() + 34 * 3_600_000).toISOString()
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ ...mockBookings.data[0], plannedFrom, plannedTo }] }),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    await expect(page.getByRole('button', { name: 'Stornieren' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Übergabe' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nicht erschienen' })).toHaveCount(0)
    expect(errors).toEqual([])
    await page.getByRole('button', { name: 'Stornieren' }).scrollIntoViewIfNeeded()
    await testInfo.attach('future-reservation-no-no-show-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2350: a reservation from yesterday keeps no-show in the timeline (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const plannedFrom = new Date(Date.now() - 30 * 3_600_000).toISOString()
    const plannedTo = new Date(Date.now() - 20 * 3_600_000).toISOString()
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ ...mockBookings.data[0], plannedFrom, plannedTo }] }),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    const noShow = page.getByRole('button', { name: 'Nicht erschienen' })
    await expect(noShow).toBeVisible()
    await noShow.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach('past-reservation-no-show-timeline-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('failed no-show shows an error and keeps the reservation listed', async ({ page }, testInfo) => {
    await setupLoanerRoutes(page, mockBookings.data)
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/no-show'),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Only reserved bookings can be marked as no-show.' }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles')
    await page.getByRole('button', { name: 'Nicht erschienen' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Nicht erschienen' }).click()

    await expect(page.locator('[data-sonner-toast]')).toBeVisible()
    await expect(page.getByText('Nicht abgeholt', { exact: true })).toBeVisible()
    await testInfo.attach('no-show-failed-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const viewport of [
    { name: 'de-375', width: 375, height: 812 },
  ]) {
    test(`booking an overdue loaner vehicle shows the overdue error (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const customer = createMockCustomer({ id: 'cust-pilot', first_name: 'Max', last_name: 'Mustermann' })
      let postBody: Record<string, unknown> | undefined
      const errors = trackErrors(page)
      for (const [path, json] of [
        ['/api/me/sites', []],
        ['/api/saved-views', { data: [] }],
        ['/api/auth/scope-context', {}],
      ] as const) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }))
      }
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([customer])),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([])),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        postBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'LOANER_VEHICLE_OVERDUE',
            message: 'This loaner vehicle is overdue and has not been returned yet.',
          }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Buchung', exact: true }).click()
      await page.getByRole('combobox').first().click()
      await page.getByRole('option', { name: /Max Mustermann/ }).click()
      await page.getByRole('dialog').getByLabel('Geplant von').fill(futureLocalInput(1, 8))
      await page.getByRole('dialog').getByLabel('Geplant bis').fill(futureLocalInput(1, 17))
      await page.getByRole('button', { name: 'Buchung anlegen' }).click()

      await expect.poll(() => postBody?.loanerVehicleId).toBe('loaner-1')
      const toast = page.locator('[data-sonner-toast]').filter({
        hasText: 'Dieser Ersatzwagen ist überfällig und noch nicht zurückgegeben',
      })
      await expect(toast).toBeVisible()
      await expect(page.getByText('Buchung angelegt')).toHaveCount(0)
      // Close the dialog so the settled toast is not hidden behind the overlay.
      await page.getByRole('button', { name: 'Abbrechen' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.waitForTimeout(600)
      await expect(toast).toBeInViewport({ ratio: 1 })
      // Only the intended 409 (and its browser console echo) may appear.
      expect(
        errors.filter((entry) => !entry.startsWith('409: ') && !entry.includes('status of 409')),
      ).toEqual([])
      await testInfo.attach(`loaner-booking-overdue-error-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const viewport of [
    { name: 'de-1280', width: 1280, height: 800 },
    { name: 'de-375', width: 375, height: 812 },
  ]) {
    test(`AUT-2522: WHEN the page loads THEN each vehicle shows exactly once and no second availability list exists (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await setupLoanerRoutes(page)
      await page.goto('/workshop/loaner-vehicles')

      // Desktop: table rows; phone: the same rows as cards. Either way one element per vehicle.
      const rows = page.locator('[data-table-row="true"]')
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toContainText('Golf Ersatz')
      await expect(page.getByText('Golf Ersatz', { exact: false }).locator('visible=true')).toHaveCount(1)
      // Anti-criterion: no second representation of the fleet.
      await expect(page.getByTestId('availability-row-loaner-1')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Verfügbarkeit' })).toHaveCount(0)
      await testInfo.attach(`loaner-fleet-once-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('AUT-2522: WHEN the page loads on a 768px tablet THEN each vehicle shows once', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1)
    await testInfo.attach('loaner-fleet-once-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('AUT-2522: WHEN the page loads THEN no vehicle name repeats outside the table or its cards (negative text count, de, 1280)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')
    const row = page.locator('[data-table-row="true"]').first()
    await expect(row).toContainText('Golf Ersatz')
    await expect(page.locator('main').getByText('Golf Ersatz').locator('visible=true')).toHaveCount(1)
    await testInfo.attach('loaner-vehicle-name-once-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('AUT-2522: WHEN a vehicle has no daily rate THEN the table shows a dash, not "Kein Tagessatz" (de, 1280)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles')
    await expect(page.locator('[data-table-row="true"]').first()).toBeVisible()
    await expect(page.locator('[data-table-row="true"]').first()).toContainText('–')
    await expect(page.getByText('Kein Tagessatz')).toHaveCount(0)
    await testInfo.attach('loaner-no-daily-rate-dash-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  /** Two vehicles: the first is blocked by `blocking` (any day), the second is free. Opens the table booking for the first one for tomorrow. */
  async function openBlockedBookingDialog(page: Page, blocking: Record<string, unknown>) {
    const second = {
      ...mockFleet[0],
      id: 'loaner-2',
      displayName: 'Polo Ersatz',
      vehicle: { ...mockFleet[0].vehicle, id: 'veh-loaner-2', model: 'Polo', plate: 'W-LOAN 2' },
    }
    await setupLoanerRoutes(page)
    const customer = createMockCustomer({ id: 'cust-pilot', first_name: 'Max', last_name: 'Mustermann' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([customer])) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [mockFleet[0], second] }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'), async (route) => {
      const url = new URL(route.request().url())
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
          asOf: new Date().toISOString(),
          data: [
            { vehicle: mockFleet[0], available: false },
            { vehicle: second, available: true },
          ],
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [blocking] }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Buchung', exact: true }).click()
    await page.getByRole('dialog').getByLabel('Geplant von').fill(futureLocalInput(1, 8))
    await page.getByRole('dialog').getByLabel('Geplant bis').fill(futureLocalInput(1, 17))
    return page.getByRole('dialog')
  }

  for (const viewport of [
    { name: 'de-1280', width: 1280, height: 800 },
    { name: 'de-375', width: 375, height: 812 },
  ]) {
    test(`booking dialog names the vehicle, warns before sending and switches to a free one (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const blocking = { ...mockBookings.data[0], plannedFrom: new Date(Date.now() - 86_400_000).toISOString(), plannedTo: new Date(Date.now() + 5 * 86_400_000).toISOString() }
      const dialog = await openBlockedBookingDialog(page, blocking)
      await dialog.getByRole('combobox').first().click()
      await page.getByRole('option', { name: /Max Mustermann/ }).click()
      await expect(dialog.getByTestId('booking-vehicle')).toContainText('2021 VW Golf · W-LOAN 1')
      await expect(dialog.getByTestId('booking-vehicle-status')).toContainText('Belegt: Pilot Customer')
      await expect(dialog.getByRole('button', { name: 'Buchung anlegen' })).toBeDisabled()
      await testInfo.attach(`loaner-booking-dialog-busy-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('radio', { name: /Auf .* Polo/ }).click()
      await expect(dialog.getByTestId('booking-vehicle')).toContainText('VW Polo · W-LOAN 2')
      await expect(dialog.getByRole('combobox').first()).toContainText('Mustermann')
      await expect(dialog.getByRole('button', { name: 'Buchung anlegen' })).toBeEnabled()
      await testInfo.attach(`loaner-booking-dialog-switched-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('booking dialog says the vehicle is overdue before sending (de-375)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const overdue = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      plannedFrom: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      plannedTo: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    }
    const dialog = await openBlockedBookingDialog(page, overdue)
    await expect(dialog.getByTestId('booking-vehicle-status')).toContainText('Überfällig bei Pilot Customer')
    await expect(dialog.getByRole('button', { name: 'Buchung anlegen' })).toBeDisabled()
    await testInfo.attach('loaner-booking-dialog-overdue-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('hand-over on a vehicle still on loan names the cause (AUT-1995)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 409)
    await setupLoanerRoutes(page)
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'),
      async (route) => {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            message: 'This loaner vehicle is already handed over on another booking.',
            code: 'LOANER_VEHICLE_ON_LOAN',
          }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()

    const toast = await expectMountedToast(page, 'noch auf einer anderen Buchung verliehen')
    await expect(page.getByText('Die Anfrage steht im Konflikt mit dem aktuellen Stand.')).toHaveCount(0)
    await attachToastShots(page, testInfo, toast, 'loaner-handover-on-loan-de')
    expect(problems).toEqual([])
  })

  for (const viewport of [
    { name: '375', width: 375, height: 812 },
    { name: 'desktop', width: 1280, height: 800 },
  ]) {
    test(`AUT-2012: hand-over shows the last reading, rejects lower km and asks to confirm a jump (de, ${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const problems = trackBrowserErrors(page, 400)
      let handOverBody: Record<string, unknown> | undefined
      await setupLoanerRoutes(page)
      await mockLastOdometer(page, { odometer: 18712, recordedAt: '2026-12-06T10:00:00.000Z' })
      await page.route(
        AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'),
        async (route) => {
          handOverBody = route.request().postDataJSON() as Record<string, unknown>
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }),
          })
        },
      )

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Übergabe' }).click()
      const odometer = page.getByLabel('Kilometerstand')
      await expect(odometer).toHaveValue('18.712')
      await expect(page.getByTestId('handover-odometer-last')).toContainText('Zuletzt 18.712 km am')
      await testInfo.attach(`loaner-handover-last-odometer-prefilled-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('radio', { name: '¾' }).click()
      await page.getByLabel('Führerschein geprüft').check()
      await page.getByLabel('Ohne Ablaufdatum').check()
      await odometer.fill('1871')
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByText('Kleiner als der letzte Stand')).toBeVisible()
      expect(handOverBody).toBeUndefined()
      await testInfo.attach(`loaner-handover-km-below-last-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await odometer.fill('19713')
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(page.getByText('Sprung über 1.000 km: bitte bestätigen')).toBeVisible()
      await expect(page.getByLabel(/Über 1\.000 km mehr als zuletzt/)).toBeVisible()
      expect(handOverBody).toBeUndefined()
      await testInfo.attach(`loaner-handover-km-jump-confirm-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByLabel(/Über 1\.000 km mehr als zuletzt/).check()
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect.poll(() => handOverBody).toMatchObject({ odometerOut: 19713, confirmOdometerJump: true })
      expect(problems).toEqual([])
    })
  }

  test('AUT-2012: vehicle without a known reading starts with an empty km field (empty state, de)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 400)
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await expect(page.getByLabel('Kilometerstand')).toHaveValue('')
    await expect(page.getByTestId('handover-odometer-last')).toHaveCount(0)
    await testInfo.attach('loaner-handover-no-last-odometer-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('AUT-3979: "125 000" at the first hand-over is saved as 125000, "125,5" and letters get a field hint (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    let handOverBody: Record<string, unknown> | undefined
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), async (route) => {
      handOverBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], status: 'HANDED_OVER' }) })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    const odometer = page.getByLabel('Kilometerstand')
    await expect(odometer).toHaveValue('')
    await expect(odometer).toHaveAttribute('inputmode', 'numeric')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()

    const error = page.locator('#handover-odometer-error')
    for (const [raw, shot] of [['125,5', 'decimal'], ['abc', 'letters']]) {
      await odometer.fill(raw)
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect(error).toHaveText('Kilometerstand ungültig')
      await error.scrollIntoViewIfNeeded()
      await testInfo.attach(`loaner-handover-km-${shot}-hint-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    expect(handOverBody).toBeUndefined()

    await odometer.fill('125 000')
    await odometer.blur()
    await expect(odometer).toHaveValue('125.000')
    await odometer.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-handover-km-grouped-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    await expect.poll(() => handOverBody?.odometerOut).toBe(125000)
    expect(problems).toEqual([])
  })

  test('AUT-2012: server rejects a stale hand-over reading below the last one (error state, de)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 400)
    await setupLoanerRoutes(page)
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'),
      (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: 'Handover odometer must not be below the last known odometer of the vehicle.',
            code: 'LOANER_ODOMETER_OUT_BELOW_LAST',
            params: { minOdometer: '18712' },
          }),
        }),
    )
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByLabel('Ohne Ablaufdatum').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    const toast = await expectMountedToast(page, 'mindestens 18.712 sein')
    await attachToastShots(page, testInfo, toast, 'loaner-handover-km-below-last-server-de')
    expect(problems).toEqual([])
  })

  test('return below the handover reading names the minimum odometer (AUT-1995)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 400)
    const handedOver = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      odometerOut: 17000, // stale client value: the server minimum (18450) still has to be reported
      fuelOut: 80,
      driverLicenceChecked: true,
      handedOverAt: '2026-10-10T09:00:00.000Z',
    }
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [handedOver] }),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return'),
      async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: 'Return odometer must be greater than or equal to handover odometer.',
            code: 'LOANER_ODOMETER_IN_INVALID',
            params: { minOdometer: '18450' },
          }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Rückgabe', exact: true }).click()
    await page.getByLabel('Kilometerstand').fill('18000')
    await page.getByRole('radio', { name: '¾' }).click()
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()

    const error = page.locator('#return-odometer-error')
    await expect(error).toContainText('mindestens 18.450 sein')
    await error.scrollIntoViewIfNeeded()
    await testInfo.attach('loaner-return-odometer-minimum-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('booking an already reserved vehicle names the booked period (AUT-1995)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 409)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'cust-pilot', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer' }],
          total: 1,
          page: 1,
          pageSize: 10,
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 409,
          message: 'The loaner vehicle already has an overlapping active booking.',
          code: 'LOANER_BOOKING_OVERLAP',
          params: { bookedFrom: '07.12.2026 08:30', bookedTo: '07.12.2026 19:00' },
        }),
      })
    })

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Buchung', exact: true }).click()
    await page.getByText('Kunde wählen').click()
    await page.getByRole('option', { name: /Pilot Customer/ }).click()
    await page.getByRole('button', { name: 'Buchung anlegen' }).click()

    const toast = await expectMountedToast(page, 'Der Wagen ist von 07.12.2026 08:30 bis 07.12.2026 19:00 bereits gebucht.')
    await attachToastShots(page, testInfo, toast, 'loaner-booking-overlap-period-de')
    expect(problems).toEqual([])
  })

  async function openBookingDialogWithCustomer(page: Page) {
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'cust-pilot', type: 'PRIVATE', first_name: 'Pilot', last_name: 'Customer' }],
          total: 1,
          page: 1,
          pageSize: 10,
        }),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Buchung', exact: true }).click()
    return page.getByRole('dialog')
  }

  for (const viewport of [
    { name: 'de-1280', width: 1280, height: 800 },
    { name: 'de-375', width: 375, height: 812 },
  ]) {
    test(`booking dialog is prefilled on 15 minutes and offers quick ranges (AUT-2006, ${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const dialog = await openBookingDialogWithCustomer(page)
      const from = await dialog.getByLabel('Geplant von').inputValue()
      const to = await dialog.getByLabel('Geplant bis').inputValue()
      expect(Number(from.slice(-2)) % 15).toBe(0)
      expect(to.endsWith('T18:00')).toBe(true)
      await expect(dialog.getByTestId('booking-period-issue')).toHaveCount(0)
      await expect(dialog.getByRole('radio', { name: 'Bis Fertigstellung' })).toHaveCount(0)

      await dialog.getByRole('radio', { name: '2 Tage' }).click()
      const expectedTo = await page.evaluate((value) => {
        const date = new Date(value)
        date.setDate(date.getDate() + 2)
        const pad = (n: number) => String(n).padStart(2, '0')
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
      }, from)
      await expect(dialog.getByLabel('Geplant bis')).toHaveValue(expectedTo)
      await testInfo.attach(`loaner-booking-period-prefilled-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('selecting an order prefills the period from its appointment (AUT-2006, de-375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const start = futureLocalInput(2, 7, 52)
    const end = futureLocalInput(3, 15, 1)
    const toIso = (value: string) => new Date(value).toISOString()
    const dialog = await openBookingDialogWithCustomer(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            {
              id: 'order-1',
              order_number: 'WO-1001',
              scheduled_start_at: toIso(start),
              scheduled_end_at: toIso(end),
              tasks: [],
            },
          ]),
        ),
      })
    })
    await page.getByText('Kunde wählen').click()
    await page.getByRole('option', { name: /Pilot Customer/ }).click()
    await dialog.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: 'WO-1001' }).click()

    await expect(dialog.getByLabel('Geplant von')).toHaveValue(futureLocalInput(2, 7, 45))
    await expect(dialog.getByLabel('Geplant bis')).toHaveValue(futureLocalInput(3, 15, 15))
    await expect(dialog.getByRole('radio', { name: 'Bis Fertigstellung' })).toBeVisible()
    await testInfo.attach('loaner-booking-period-from-order-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('booking with a start in the past asks before creating (AUT-2006, de-375)', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openBookingDialogWithCustomer(page)
    await dialog.getByLabel('Geplant von').fill(futureLocalInput(-1, 8))
    await dialog.getByLabel('Geplant bis').fill(futureLocalInput(2, 17))
    await expect(dialog.getByTestId('booking-period-issue')).toHaveText('Der Beginn liegt in der Vergangenheit.')
    await expect(dialog.getByRole('button', { name: 'Trotzdem anlegen' })).toBeEnabled()
    await testInfo.attach('loaner-booking-period-start-past-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    let postBody: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      postBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockBookings.data[0], id: 'booking-new' }) })
    })
    await page.getByText('Kunde wählen').click()
    await page.getByRole('option', { name: /Pilot Customer/ }).click()
    await dialog.getByRole('button', { name: 'Trotzdem anlegen' }).click()
    await expect.poll(() => postBody?.plannedFrom).toBe(new Date(futureLocalInput(-1, 8)).toISOString())
    expect(problems).toEqual([])
  })

  test('booking over 14 days asks before creating (AUT-2006, de-375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openBookingDialogWithCustomer(page)
    await dialog.getByLabel('Geplant von').fill(futureLocalInput(1, 8))
    await dialog.getByLabel('Geplant bis').fill(futureLocalInput(40, 8))
    await expect(dialog.getByTestId('booking-period-issue')).toHaveText('Die Dauer beträgt über 14 Tage.')
    await expect(dialog.getByRole('button', { name: 'Trotzdem anlegen' })).toBeEnabled()
    await testInfo.attach('loaner-booking-period-too-long-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('booking with an end in the past is blocked (AUT-2006, de-375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openBookingDialogWithCustomer(page)
    await dialog.getByLabel('Geplant von').fill(futureLocalInput(-3, 8))
    await dialog.getByLabel('Geplant bis').fill(futureLocalInput(-2, 8))
    await expect(dialog.getByTestId('booking-period-issue')).toHaveText('Das Ende liegt in der Vergangenheit.')
    await expect(dialog.getByRole('button', { name: 'Trotzdem anlegen' })).toBeDisabled()
    await testInfo.attach('loaner-booking-period-end-past-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('server rejecting a past end shows the coded message (AUT-2006, de)', async ({ page }, testInfo) => {
    const problems = trackBrowserErrors(page, 400)
    await page.setViewportSize({ width: 1280, height: 900 })
    const dialog = await openBookingDialogWithCustomer(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'LOANER_PERIOD_END_IN_PAST',
          message: 'The planned end of a new loaner booking must not be in the past.',
        }),
      })
    })
    await page.getByText('Kunde wählen').click()
    await page.getByRole('option', { name: /Pilot Customer/ }).click()
    await dialog.getByRole('button', { name: 'Buchung anlegen' }).click()

    const toast = await expectMountedToast(page, 'Das Ende der Buchung liegt in der Vergangenheit.')
    // Close the dialog so the settled toast is not hidden behind the overlay, then show it fully in view.
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.waitForTimeout(600)
    await expect(toast).toBeInViewport({ ratio: 1 })
    await attachToastShots(page, testInfo, toast, 'loaner-booking-end-past-server-de')
    expect(problems).toEqual([])
  })

  test.describe('extend a handed-over booking', () => {
    test.use({ locale: 'de-AT', timezoneId: 'Europe/Vienna' })

    /** Days from now on a full minute, as a `datetime-local` field keeps it. */
    function fromNow(days: number) {
      return new Date(Math.floor(Date.now() / 60_000) * 60_000 + days * 24 * 3_600_000).toISOString()
    }

    const handedOver = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
      // Relative to the run: a new return date must lie in the future (AUT-4002).
      plannedFrom: fromNow(-1),
      plannedTo: fromNow(2),
      handedOverAt: fromNow(-1),
    }
    const LOANER_API = /\/api\/workshop\/loaner-/

    function watchErrors(page: import('@playwright/test').Page, expectedStatus?: number) {
      const errors: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
          errors.push(message.text())
        }
      })
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('response', (response) => {
        if (response.status() >= 400 && response.status() !== expectedStatus && LOANER_API.test(response.url())) {
          errors.push(`${response.status()} ${response.url()}`)
        }
      })
      return errors
    }

    async function setupHandedOver(page: import('@playwright/test').Page, overdue: () => boolean) {
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [handedOver] }) })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: overdue() ? [handedOver] : [] }),
        })
      })
    }

    test('sends only plannedTo for +1 day (de, desktop)', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      let patchBody: Record<string, unknown> | undefined
      await setupHandedOver(page, () => false)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...handedOver, plannedTo: patchBody.plannedTo }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Verlängern', exact: true }).click()
      await page.getByRole('button', { name: '+1 Tag' }).click()
      await testInfo.attach('extend-dialog-plus-one-day-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click()

      await expect.poll(() => patchBody?.plannedTo).toBe(new Date(Date.parse(handedOver.plannedTo) + 24 * 3_600_000).toISOString())
      expect(Object.keys(patchBody ?? {})).toEqual(['plannedTo'])
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(errors).toEqual([])
    })

    test('AUT-4002: WHEN the new return is earlier THEN it is named and saved as moved earlier (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      let patchBody: Record<string, unknown> | undefined
      await setupHandedOver(page, () => false)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...handedOver, plannedTo: patchBody.plannedTo }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Verlängern', exact: true }).click()
      const dialog = page.getByRole('dialog')
      const field = dialog.getByLabel('Neues Rückgabedatum')
      // One day before the booked end, in the browser's local time.
      const earlier = await field.evaluate((input: HTMLInputElement) => {
        const date = new Date(input.value)
        date.setDate(date.getDate() - 1)
        date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
        return date.toISOString().slice(0, 16)
      })
      await field.fill(earlier)
      await expect(dialog.getByRole('heading', { name: 'Rückgabe vorverlegen' })).toBeVisible()
      await testInfo.attach('loaner-return-move-earlier-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Vorverlegen' }).click()

      await expect(page.getByText('Rückgabetermin vorverlegt')).toBeVisible()
      expect(Date.parse(String(patchBody?.plannedTo))).toBeLessThan(Date.parse(handedOver.plannedTo))
      expect(errors).toEqual([])
    })

    test('extends from the overdue card and leaves the overdue list (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      let extended = false
      await setupHandedOver(page, () => !extended)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        extended = true
        const body = route.request().postDataJSON() as { plannedTo: string }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...handedOver, plannedTo: body.plannedTo }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      const card = page.getByText('Überfällige Rückgaben').locator('xpath=../..')
      await expect(card).toBeVisible()
      await testInfo.attach('overdue-card-before-extend-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      await card.getByRole('button', { name: 'Verlängern' }).click()
      await page.getByRole('button', { name: '+1 Tag' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click()

      await expect(page.getByText('Überfällige Rückgaben')).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await testInfo.attach('overdue-card-gone-after-extend-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('overdue card names vehicle, customer link, tel link, duration and note (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      const overdueBooking = {
        ...handedOver,
        plannedTo: new Date(Date.now() - 3 * 24 * 3_600_000 - 60_000).toISOString(),
        notes: 'Kunde telefonisch nicht erreichbar',
        customer: { id: 'cust-1', firstName: 'Gerhard', lastName: 'Moser', companyName: null, phone: '+43 664 1234567' },
        customerId: 'cust-1',
        loanerVehicle: { id: 'loaner-1', displayName: 'Polo Ersatz', siteId: 'site-1', vehicle: { make: 'VW', model: 'Polo', year: 2020, plate: 'W-ERS1UA', vin: null } },
      }
      await setupHandedOver(page, () => true)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [overdueBooking] }) })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      const row = page.getByTestId('loaner-overdue-row')
      await expect(row).toContainText('W-ERS1UA · VW Polo')
      await expect(row).toContainText('überfällig seit 3 Tagen')
      await expect(row).toContainText('Kunde telefonisch nicht erreichbar')
      await expect(row.getByTestId('customer-name-link')).toHaveAttribute('href', '/customers/cust-1')
      const tel = row.getByRole('link', { name: /Anrufen/ })
      await expect(tel).toHaveAttribute('href', 'tel:+43 664 1234567')
      expect((await tel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach('overdue-card-contact-details-de-375', { body: await row.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('names the conflicting follow-up booking at 375px', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page, 409)
      await setupHandedOver(page, () => true)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'LOANER_BOOKING_OVERLAP',
            message: 'overlap',
            // Shape of the real client-safe 409 (the global filter drops `conflict`).
            bookedFrom: '13.10.2026 10:00',
            bookedTo: '15.10.2026 20:00',
            bookedBy: 'Next Customer',
            params: { bookedFrom: '13.10.2026 10:00', bookedTo: '15.10.2026 20:00', bookedBy: 'Next Customer' },
          }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByText('Überfällige Rückgaben').locator('xpath=../..').getByRole('button', { name: 'Verlängern' }).click()
      await page.getByRole('button', { name: '+1 Tag' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click()

      await expect(page.getByRole('alert').filter({ hasText: 'für Next Customer gebucht' })).toBeVisible()
      await testInfo.attach('extend-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })

  test.describe('edit a reserved booking and booking notes (AUT-2016)', () => {
    test.use({ locale: 'de-AT', timezoneId: 'Europe/Vienna' })

    const LONG_NOTE =
      'Kundin kommt eine Stunde später, Kindersitz gewünscht und Rückgabe bitte telefonisch bestätigen, bevor der Wagen weitergegeben wird.'
    const SHORT_NOTE = 'Kindersitz gewünscht'
    const customer = createMockCustomer({ id: 'cust-pilot', first_name: 'Max', last_name: 'Mustermann' })

    function watchErrors(page: Page, expectedStatus?: number) {
      const errors: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
          errors.push(message.text())
        }
      })
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('response', (response) => {
        if (
          response.status() >= 400 &&
          response.status() !== expectedStatus &&
          /\/api\/workshop\/loaner-/.test(response.url())
        ) {
          errors.push(`${response.status()} ${response.url()}`)
        }
      })
      return errors
    }

    async function mockOrders(page: Page) {
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([])),
        }),
      )
    }

    test('moves a reservation by one hour and adds a note (de, desktop)', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      let current: Record<string, unknown> = mockBookings.data[0]
      let patchBody: Record<string, unknown> | undefined
      await setupLoanerRoutes(page)
      await mockOrders(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [current] }) })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchBody = route.request().postDataJSON() as Record<string, unknown>
        current = { ...current, ...patchBody }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Bearbeiten' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: 'Buchung bearbeiten' })).toBeVisible()
      await expect(dialog.getByLabel('Geplant von')).toHaveValue('2026-10-10T10:00')
      await expect(dialog.getByLabel('Geplant bis')).toHaveValue('2026-10-12T20:00')
      await dialog.getByLabel('Geplant von').fill('2026-10-10T11:00')
      await dialog.getByLabel('Geplant bis').fill('2026-10-12T21:00')
      await dialog.getByLabel('Notiz (optional)').fill(SHORT_NOTE)
      await testInfo.attach('booking-edit-dialog-prefilled-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      await expect.poll(() => patchBody?.plannedFrom).toBe('2026-10-10T09:00:00.000Z')
      // Only what changed: the unchanged order is not sent.
      expect(patchBody).toEqual({
        plannedFrom: '2026-10-10T09:00:00.000Z',
        plannedTo: '2026-10-12T19:00:00.000Z',
        notes: SHORT_NOTE,
      })
      await expect(page.getByText('Buchung geändert')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByTestId('loaner-note-booking-1')).toContainText(SHORT_NOTE)
      await testInfo.attach('booking-edit-saved-note-in-timeline-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('names the overlapping booking when the new period collides (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page, 409)
      await setupLoanerRoutes(page)
      await mockOrders(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'LOANER_BOOKING_OVERLAP',
            message: 'The loaner vehicle already has an overlapping active booking.',
            bookedFrom: '13.10.2026 10:00',
            bookedTo: '15.10.2026 20:00',
          }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Bearbeiten' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Geplant bis').fill('2026-10-13T21:00')
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      const alert = dialog.getByRole('alert').filter({ hasText: 'Der Wagen ist von 13.10.2026 10:00 bis 15.10.2026 20:00 bereits gebucht' })
      await expect(alert).toBeVisible()
      // The dialog body scrolls under the pinned footer: the message must be on screen, not just in the DOM.
      await expect(alert).toBeInViewport({ ratio: 1 })
      await expect(dialog).toBeVisible()
      await testInfo.attach('booking-edit-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('switches the linked workshop order and sends only the order (de, desktop)', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const linked = {
        ...mockBookings.data[0],
        workshopOrderId: 'order-1',
        workshopOrder: { id: 'order-1', orderNumber: 'WO-2026-0001' },
      }
      let patchBody: Record<string, unknown> | undefined
      await setupLoanerRoutes(page)
      await mockBookingsList(page, [linked])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockListResponse([
              { id: 'order-1', orderNumber: 'WO-2026-0001' },
              { id: 'order-2', orderNumber: 'WO-2026-0002' },
            ]),
          ),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...linked, workshopOrderId: 'order-2', workshopOrder: { id: 'order-2', orderNumber: 'WO-2026-0002' } }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await expect(page.getByRole('link', { name: 'WO-2026-0001' })).toBeVisible()
      await page.getByRole('button', { name: 'Bearbeiten' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('combobox')).toContainText('WO-2026-0001')
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: 'WO-2026-0002' }).click()
      await expect(dialog.getByRole('combobox')).toContainText('WO-2026-0002')
      await testInfo.attach('booking-edit-order-switched-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      await expect.poll(() => patchBody).toEqual({ workshopOrderId: 'order-2' })
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(errors).toEqual([])
    })

    test('a booking without a note shows none and the edit field starts empty (empty state)', async ({ page }, testInfo) => {
      await setupLoanerRoutes(page)
      await mockOrders(page)
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await expect(page.getByRole('heading', { name: /Buchungen/ })).toBeVisible()
      await expect(page.getByTestId('loaner-note-booking-1')).toHaveCount(0)
      await page.getByRole('button', { name: 'Bearbeiten' }).click()
      await expect(page.getByRole('dialog').getByLabel('Notiz (optional)')).toHaveValue('')
      await testInfo.attach('booking-edit-empty-note-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('a long note is cut short in the timeline and the overdue card, "mehr" shows it all (de, 375px)', async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      const overdue = {
        ...mockBookings.data[0],
        id: 'booking-overdue',
        status: 'HANDED_OVER',
        odometerOut: 15000,
        fuelOut: 80,
        driverLicenceChecked: true,
        handedOverAt: '2026-10-10T09:00:00.000Z',
        notes: LONG_NOTE,
      }
      await setupLoanerRoutes(page)
      await mockOrders(page)
      await mockBookingsList(page, [overdue])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [overdue] }) }),
      )
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

      const card = page.getByText('Überfällige Rückgaben').locator('xpath=../..')
      const cardNote = card.getByTestId('loaner-note-booking-overdue')
      await expect(cardNote).toContainText('…')
      await expect(cardNote).not.toContainText('weitergegeben wird')
      await cardNote.scrollIntoViewIfNeeded()
      await testInfo.attach('overdue-card-note-truncated-de-375', { body: await page.screenshot(), contentType: 'image/png' })

      const more = card.getByRole('button', { name: 'mehr' })
      expect((await more.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await more.click()
      await expect(cardNote).toContainText('weitergegeben wird')
      await cardNote.scrollIntoViewIfNeeded()
      await testInfo.attach('overdue-card-note-expanded-de-375', { body: await page.screenshot(), contentType: 'image/png' })

      const timelineNote = page.getByTestId('loaner-note-booking-overdue').first()
      await expect(timelineNote).toBeVisible()
      expect(errors).toEqual([])
    })

    test('creates a booking with a note (de, desktop)', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      let postBody: Record<string, unknown> | undefined
      await setupLoanerRoutes(page)
      await mockOrders(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([customer])),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        postBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ ...mockBookings.data[0], id: 'booking-new', notes: SHORT_NOTE }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Buchung', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').first().click()
      await page.getByRole('option', { name: /Max Mustermann/ }).click()
      await dialog.getByLabel('Notiz (optional)').fill(`  ${SHORT_NOTE}  `)
      await testInfo.attach('booking-create-with-note-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Buchung anlegen' }).click()

      await expect.poll(() => postBody?.notes).toBe(SHORT_NOTE)
      await expect(page.getByText('Buchung angelegt')).toBeVisible()
      expect(errors).toEqual([])
    })
  })

  test.describe('fleet maintenance (AUT-2008)', () => {
    type FleetVehicle = (typeof mockFleet)[number] & Record<string, unknown>

    /** A stateful fleet: PATCH merges into the vehicle, DELETE removes it, GET honours includeInactive. */
    async function mockManagedFleet(page: Page, options: { deleteStatus?: number; bookings?: unknown[] } = {}) {
      const fleet: FleetVehicle[] = mockFleet.map((vehicle) => ({ ...vehicle }))
      const requests: { patch: Record<string, unknown>[]; deletes: number; listQueries: string[] } = {
        patch: [],
        deletes: 0,
        listQueries: [],
      }
      await setupLoanerRoutes(page)
      if (options.bookings) await mockBookingsList(page, options.bookings)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        const url = new URL(route.request().url())
        requests.listQueries.push(url.search)
        const includeInactive = url.searchParams.get('includeInactive') === 'true'
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: fleet.filter((vehicle) => includeInactive || vehicle.active) }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'), async (route) => {
        const url = new URL(route.request().url())
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            from: url.searchParams.get('from') ?? '',
            to: url.searchParams.get('to') ?? '',
            asOf: new Date().toISOString(),
            data: fleet
              .filter((vehicle) => vehicle.active)
              .map((vehicle) => ({ vehicle, available: vehicle.status === 'AVAILABLE' })),
          }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1'), async (route) => {
        const method = route.request().method()
        if (method === 'PATCH') {
          const body = route.request().postDataJSON() as Record<string, unknown>
          requests.patch.push(body)
          Object.assign(fleet[0], body)
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fleet[0]) })
          return
        }
        if (method === 'DELETE') {
          requests.deletes += 1
          if (options.deleteStatus) {
            await route.fulfill({
              status: options.deleteStatus,
              contentType: 'application/json',
              body: JSON.stringify({ statusCode: options.deleteStatus, code: 'LOANER_FLEET_DELETE_BLOCKED', message: 'blocked' }),
            })
            return
          }
          fleet.splice(0, 1)
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'loaner-1', deleted: true }) })
          return
        }
        await route.fallback()
      })
      return requests
    }

    async function openRowMenu(page: Page) {
      await page.getByRole('button', { name: 'Aktionen für Ersatzfahrzeug Golf Ersatz' }).click()
    }

    test('edit changes name, daily rate and insurance note', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockManagedFleet(page)
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Bearbeiten' }).click()
      const dialog = page.getByRole('dialog', { name: 'Ersatzfahrzeug bearbeiten' })
      await dialog.getByLabel('Name').fill('Scala Ersatz')
      await dialog.getByLabel('Tagessatz inkl. USt').fill('45')
      await dialog.getByLabel('Versicherungshinweis').fill('Vollkasko, SB 500')
      await dialog.getByLabel('Aufbereitung nach Rückgabe').check()
      await dialog.getByLabel('Tankgröße (Liter)').fill('45')
      await testInfo.attach('loaner-edit-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect.poll(() => requests.patch[0]).toEqual({
        displayName: 'Scala Ersatz',
        dailyRateCents: 4500,
        insuranceNote: 'Vollkasko, SB 500',
        insuranceValidUntil: null,
        prepareAfterReturn: true,
        tankLiters: 45,
      })
      await expect(page.getByRole('cell', { name: 'Scala Ersatz', exact: true })).toBeVisible()
      await testInfo.attach('loaner-edit-saved-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('AUT-2513: edit dialog shows the daily-rate limit at the field, keeps the dialog and input, no toast (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const problems = trackBrowserErrors(page, 400)
      await mockManagedFleet(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1'), async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            code: 'LOANER_DAILY_RATE_TOO_LARGE',
            message: ['dailyRateCents is too large'],
            field_issues: [{ field: 'dailyRateCents', code: 'LOANER_DAILY_RATE_TOO_LARGE' }],
          }),
        })
      })
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Bearbeiten' }).click()
      const dialog = page.getByRole('dialog', { name: 'Ersatzfahrzeug bearbeiten' })
      await dialog.getByLabel('Tagessatz').fill('999999999')
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect(dialog.getByRole('alert').filter({ hasText: 'Tagessatz zu hoch (max. 1.000,00 €)' })).toBeVisible()
      await expect(dialog.getByLabel('Tagessatz')).toHaveValue('999999999')
      await expect(dialog.getByLabel('Tagessatz')).toHaveAttribute('aria-invalid', 'true')
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      await testInfo.attach('aut2513-edit-dialog-rate-too-large-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('AUT-2018: a vehicle in preparation shows its status and "Wieder verfügbar" sets it ready (de, desktop)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 1280, height: 800 })
      const requests = await mockManagedFleet(page, { bookings: [] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ ...mockFleet[0], status: 'PREPARATION', prepareAfterReturn: true }] }),
        })
      })
      await page.goto('/workshop/loaner-vehicles')
      await expect(page.getByText('Aufbereitung', { exact: true }).first()).toBeVisible()
      await openRowMenu(page)
      await expect(page.getByRole('menuitem', { name: 'In Werkstatt' })).toHaveCount(0)
      await testInfo.attach('loaner-preparation-status-ready-action-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('menuitem', { name: 'Wieder verfügbar' }).click()
      await expect.poll(() => requests.patch[0]).toEqual({ status: 'AVAILABLE', active: true })
      expect(errors).toEqual([])
    })

    test('AUT-2018: hand-over of a reserved booking is blocked with a reason while the vehicle is in preparation (de, 375px)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      await mockManagedFleet(page, { bookings: mockBookings.data })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ ...mockFleet[0], status: 'PREPARATION', prepareAfterReturn: true }] }),
        })
      })
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      const blocked = page.getByTestId('loaner-handover-blocked')
      await expect(blocked).toContainText('Aufbereitung läuft')
      await expect(page.getByRole('button', { name: 'Übergabe', exact: true })).toHaveCount(0)
      await blocked.scrollIntoViewIfNeeded()
      await testInfo.attach('loaner-handover-blocked-preparation-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    for (const viewport of [
      { name: 'desktop', width: 1280, height: 800 },
      { name: '375', width: 375, height: 812 },
    ]) {
      test(`in workshop lists the affected reservations and blocks booking (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const requests = await mockManagedFleet(page, { bookings: mockBookings.data })
        await page.goto('/workshop/loaner-vehicles')
        await test.step('in workshop dialog lists the affected reservations and blocks booking', async () => {
          await openRowMenu(page)
          await page.getByRole('menuitem', { name: 'In Werkstatt' }).click()
          const dialog = page.getByRole('dialog', { name: 'In Werkstatt: Golf Ersatz' })
          await expect(dialog.getByRole('list', { name: 'Betroffene Reservierungen' })).toContainText('Pilot Customer')
          await testInfo.attach(`loaner-maintenance-affected-de-${viewport.name}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
          await dialog.getByRole('button', { name: 'In Werkstatt setzen' }).click()
          await expect.poll(() => requests.patch[0]).toEqual({ status: 'MAINTENANCE' })
          await expect(page.getByText('Wartung', { exact: true }).first()).toBeVisible()
          // Not bookable afterwards: no booking action for the vehicle.
          await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
          await expect(page.getByText('Buchungen · Golf Ersatz')).toBeVisible()
          await expect(page.getByRole('button', { name: 'Buchung', exact: true })).toHaveCount(0)
          await openRowMenu(page)
          await expect(page.getByRole('menuitem', { name: 'Wieder verfügbar' })).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'In Werkstatt' })).toHaveCount(0)
          await testInfo.attach(`loaner-maintenance-set-de-${viewport.name}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
          expect(errors).toEqual([])
        })

        // The vehicle is in the workshop now (requests.patch[0]); the desktop run also takes it back into the fleet.
        if (viewport.name === 'desktop') {
          await test.step('available again reverts the vehicle to bookable', async () => {
            expect(requests.patch).toHaveLength(1)
            await page.goto('/workshop/loaner-vehicles')
            await openRowMenu(page)
            await page.getByRole('menuitem', { name: 'Wieder verfügbar' }).click()
            await expect.poll(() => requests.patch[1]).toEqual({ status: 'AVAILABLE', active: true })
            await expect(page.getByText('Wagen wieder buchbar')).toBeVisible()
            await testInfo.attach('loaner-available-again-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
            expect(errors).toEqual([])
          })
        }
      })
    }

    test('in workshop without open reservations says so (empty state)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockManagedFleet(page, { bookings: [] })
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'In Werkstatt' }).click()
      await expect(page.getByRole('dialog').getByText('Keine offenen Reservierungen.')).toBeVisible()
      await testInfo.attach('loaner-maintenance-no-reservations-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('retire hides the vehicle and "Außer Dienst anzeigen" brings it back', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockManagedFleet(page)
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Außer Dienst' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Außer Dienst setzen' }).click()
      await expect.poll(() => requests.patch[0]).toEqual({ status: 'RETIRED', active: false })
      await expect(page.getByRole('cell', { name: 'Golf Ersatz', exact: true })).toHaveCount(0)
      await page.getByLabel('Außer Dienst anzeigen').click()
      await expect(page.getByRole('cell', { name: 'Golf Ersatz', exact: true })).toBeVisible()
      expect(requests.listQueries.some((query) => query.includes('includeInactive=true'))).toBe(true)
      await testInfo.attach('loaner-retired-shown-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('remove asks first and deletes a vehicle without history', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockManagedFleet(page, { bookings: [] })
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Entfernen' }).click()
      const dialog = page.getByRole('dialog', { name: 'Entfernen: Golf Ersatz' })
      await expect(dialog).toBeVisible()
      expect(requests.deletes).toBe(0)
      await testInfo.attach('loaner-remove-confirm-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Entfernen' }).click()
      await expect.poll(() => requests.deletes).toBe(1)
      await expect(page.getByRole('cell', { name: 'Golf Ersatz', exact: true })).toHaveCount(0)
      expect(errors).toEqual([])
    })

    test('remove with history explains and points to "Außer Dienst" instead of a raw error (375)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      const requests = await mockManagedFleet(page, { bookings: mockBookings.data })
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Entfernen' }).click()
      const dialog = page.getByRole('dialog', { name: 'Entfernen: Golf Ersatz' })
      await expect(dialog.getByText('Hat Buchungen. Stattdessen „Außer Dienst“ wählen.')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Entfernen' })).toBeDisabled()
      expect(requests.deletes).toBe(0)
      await testInfo.attach('loaner-remove-history-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a server-side delete block shows the translated hint (error state)', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: '/api/workshop/loaner-vehicles/loaner-1' })
      await mockManagedFleet(page, { bookings: [], deleteStatus: 409 })
      await page.goto('/workshop/loaner-vehicles')
      await openRowMenu(page)
      await page.getByRole('menuitem', { name: 'Entfernen' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Entfernen' }).click()
      const toast = await expectMountedToast(page, 'Wagen hat Buchungen. Bitte „Außer Dienst“ statt löschen.')
      await attachToastShots(page, testInfo, toast, 'loaner-remove-blocked-de-desktop')
      expect(errors).toEqual([])
    })

    test('Cmd+K lists the fleet actions and ?action=loanerVehicle.maintenance opens the workshop dialog', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockManagedFleet(page, { bookings: mockBookings.data })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      )
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await expect(page.getByText('Buchungen · Golf Ersatz')).toBeVisible()
      // The palette acts on the focused fleet row.
      await page.getByRole('cell', { name: 'Golf Ersatz', exact: true }).click()
      await page.keyboard.press('Control+k')
      const palette = page.getByRole('dialog', { name: 'Globale Suche' })
      for (const name of ['Bearbeiten', 'In Werkstatt', 'Außer Dienst', 'Entfernen']) {
        await expect(palette.getByRole('option', { name: new RegExp(`^${name}`) })).toBeVisible()
      }
      await testInfo.attach('loaner-cmdk-fleet-actions-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerVehicle.maintenance')
      await expect(page.getByRole('dialog', { name: 'In Werkstatt: Golf Ersatz' })).toBeVisible()
      await testInfo.attach('loaner-cmdk-maintenance-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })

  test.describe('AUT-2007 add loaner vehicle dialog', () => {
    const customerGolf = {
      id: 'veh-customer-golf',
      make: 'VW',
      model: 'Golf',
      year: 2019,
      plate: 'W-12345AB',
      customer_id: 'cust-max',
      customer: { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann' },
    }
    const houseIbiza = {
      id: 'veh-house-ibiza',
      make: 'Seat',
      model: 'Ibiza',
      year: 2023,
      plate: 'W-HAUS 1',
      customer_id: null,
      customer: null,
    }

    async function mockSearch(page: Page, vehicles: unknown[]) {
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { vehicles, customers: [] },
            meta: { total: vehicles.length, page: 1, limit: 20, totalPages: 1 },
          }),
        }),
      )
    }

    function mockFleetCreate(page: Page, onPost: (body: Record<string, unknown>) => void) {
      return page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        onPost(route.request().postDataJSON())
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...mockFleet[0], id: 'loaner-new' }) })
      })
    }

    async function openAddDialog(page: Page) {
      await page.goto('/workshop/loaner-vehicles')
      await page.getByRole('button', { name: 'Ersatzfahrzeug', exact: true }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Ersatzfahrzeug hinzufügen' })
      await expect(dialog).toBeVisible()
      return dialog
    }

    for (const width of [375, 1280]) {
    test(`AUT-2519: WHEN the add dialog opens THEN the search field has the focus, not Schließen (de, ${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await setupLoanerRoutes(page)
      await mockSearch(page, [])
      const dialog = await openAddDialog(page)

      await expect(dialog.getByLabel('Fahrzeug suchen')).toBeFocused()
      await expect(dialog.getByRole('button', { name: 'Schließen' })).not.toBeFocused()
      await testInfo.attach(`loaner-add-dialog-focus-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    }

    test('customer vehicle is not selectable in the search (de, desktop)', async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await setupLoanerRoutes(page)
      await mockSearch(page, [customerGolf])
      const dialog = await openAddDialog(page)

      await dialog.getByLabel('Fahrzeug suchen').fill('W-12345')

      await expect(dialog.getByTestId('loaner-customer-vehicles-hidden')).toHaveText('1 Kundenfahrzeug ausgeblendet')
      await expect(dialog.getByText('Kein Hausfahrzeug gefunden.')).toBeVisible()
      await expect(dialog.getByRole('button', { name: /W-12345AB/ })).toHaveCount(0)
      expect(problems).toEqual([])
      await testInfo.attach('loaner-add-customer-vehicle-hidden-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('house vehicle is offered next to a hidden customer vehicle and saved (de, desktop)', async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      let posted: Record<string, unknown> | null = null
      await setupLoanerRoutes(page)
      await mockSearch(page, [customerGolf, houseIbiza])
      await mockFleetCreate(page, (body) => {
        posted = body
      })
      const dialog = await openAddDialog(page)

      await dialog.getByLabel('Fahrzeug suchen').fill('W-')
      await expect(dialog.getByRole('button', { name: /W-12345AB/ })).toHaveCount(0)
      await dialog.getByRole('button', { name: /Seat Ibiza/ }).click()
      await expect(dialog.getByText('Ausgewählt:')).toBeVisible()
      await testInfo.attach('loaner-add-house-vehicle-selected-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      await expect(dialog).toBeHidden()
      expect(posted).toEqual({ vehicleId: 'veh-house-ibiza', displayName: 'Seat Ibiza' })
      expect(problems).toEqual([])
    })

    test('new house vehicle is created directly in the dialog (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const problems = trackErrors(page)
      let createdVehicle: Record<string, unknown> | null = null
      let posted: Record<string, unknown> | null = null
      await setupLoanerRoutes(page)
      await mockSearch(page, [])
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        createdVehicle = route.request().postDataJSON()
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'veh-new', make: 'Skoda', model: 'Fabia', year: 2024 }) })
      })
      await mockFleetCreate(page, (body) => {
        posted = body
      })
      const dialog = await openAddDialog(page)

      await dialog.getByRole('button', { name: 'Neues Hausfahrzeug anlegen' }).click()
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect(dialog.getByText('Pflichtfeld')).toHaveCount(2)
      await expect(dialog.getByText('Jahr zwischen 1900 und 2100')).toBeVisible()
      await testInfo.attach('loaner-add-new-vehicle-required-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByLabel('Kennzeichen').fill('W-NEU 1')
      await dialog.getByLabel('FIN').fill('TMBJJ7NS0P1234567')
      await dialog.getByLabel('Marke').fill('Skoda')
      await dialog.getByLabel('Modell').fill('Fabia')
      await dialog.getByLabel('Baujahr').fill('2024')
      await testInfo.attach('loaner-add-new-vehicle-filled-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      await expect(dialog).toBeHidden()
      expect(createdVehicle).toEqual({
        make: 'Skoda',
        model: 'Fabia',
        year: 2024,
        plate: 'W-NEU 1',
        vin: 'TMBJJ7NS0P1234567',
      })
      expect(posted).toEqual({ vehicleId: 'veh-new', displayName: 'Skoda Fabia' })
      expect(problems).toEqual([])
    })

    for (const width of [375, 1280]) {
    test(`AUT-2518: WHEN the vehicle is already in the fleet THEN the reason shows at the Fahrzeug field (de, ${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await setupLoanerRoutes(page)
      await mockSearch(page, [houseIbiza])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'LOANER_VEHICLE_ALREADY_IN_FLEET',
            message: 'already',
            displayName: 'Haus Ibiza',
          }),
        })
      })
      const dialog = await openAddDialog(page)

      await dialog.getByLabel('Fahrzeug suchen').fill('W-')
      await dialog.getByRole('button', { name: /Seat Ibiza/ }).click()
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      const field = dialog.getByLabel('Fahrzeug suchen')
      await expect(dialog.getByRole('alert')).toContainText('bereits in der Ersatzwagen-Flotte')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(dialog).toBeVisible()
      await testInfo.attach(`loaner-add-already-in-fleet-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    }

    test('server refusal for a customer vehicle shows the holder (error state, de, desktop)', async ({ page }, testInfo) => {
      await setupLoanerRoutes(page)
      await mockSearch(page, [houseIbiza])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            code: 'LOANER_VEHICLE_CUSTOMER_OWNED',
            message: 'owned',
            ownerName: 'Max Mustermann',
          }),
        })
      })
      const dialog = await openAddDialog(page)

      await dialog.getByLabel('Fahrzeug suchen').fill('W-')
      await dialog.getByRole('button', { name: /Seat Ibiza/ }).click()
      await dialog.getByRole('button', { name: 'Speichern' }).click()

      const toast = await expectMountedToast(page, 'Fahrzeug gehört Max Mustermann')
      await expect(dialog).toBeVisible()
      await attachToastShots(page, testInfo, toast, 'loaner-add-customer-owned-refused-de-desktop')
    })
  })

  test.describe('overdue text in table and panel (AUT-2523)', () => {
    for (const viewport of [
      { name: 'de-1280', width: 1280, height: 800 },
      { name: 'de-375', width: 375, height: 812 },
    ]) {
      for (const [hours, text] of [
        [21, 'überfällig seit 21 Std.'],
        [25, 'überfällig seit 1 Tag'],
      ] as const) {
        test(`table and panel show the same overdue text for ${hours} h (${viewport.name})`, async ({ page }, testInfo) => {
          await page.setViewportSize({ width: viewport.width, height: viewport.height })
          const errors = trackErrors(page)
          const overdueBooking = {
            ...mockBookings.data[0],
            id: 'b-overdue',
            loanerVehicleId: 'loaner-1',
            status: 'HANDED_OVER',
            plannedFrom: new Date(Date.now() - 5 * 24 * 3_600_000).toISOString(),
            plannedTo: new Date(Date.now() - hours * 3_600_000 - 60_000).toISOString(),
          }
          await setupLoanerRoutes(page)
          await mockBookingsList(page, [overdueBooking])
          await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/overdue'), async (route) => {
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [overdueBooking] }) })
          })

          await page.goto('/workshop/loaner-vehicles')
          const tableRow = viewport.width >= 768 ? page.locator('tbody tr').filter({ hasText: 'Golf' }) : page.locator('[data-table-row="true"]').filter({ hasText: 'Golf' })
          const panelRow = page.getByTestId('loaner-overdue-row')
          await expect(tableRow).toContainText(text)
          await expect(panelRow).toContainText(text)
          // Negative cross-check: exactly the table badge and the panel carry an overdue text, and it is the same one.
          await expect(page.getByText(/überfällig seit/)).toHaveCount(2)
          await expect(page.getByText(text)).toHaveCount(2)

          await tableRow.scrollIntoViewIfNeeded()
          await testInfo.attach(`loaner-overdue-table-row-${hours}h-${viewport.name}`, {
            body: await tableRow.screenshot(),
            contentType: 'image/png',
          })
          await panelRow.scrollIntoViewIfNeeded()
          await testInfo.attach(`loaner-overdue-panel-row-${hours}h-${viewport.name}`, {
            body: await panelRow.screenshot(),
            contentType: 'image/png',
          })
          await testInfo.attach(`loaner-overdue-table-panel-${hours}h-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
          expect(errors).toEqual([])
        })
      }
    }
  })

  test.describe('fleet occupancy columns (AUT-2003)', () => {
    const HOUR = 3_600_000
    const DAY = 24 * HOUR

    function fleetVehicle(id: string, displayName: string, status: string) {
      return {
        ...mockFleet[0],
        id,
        vehicleId: `veh-${id}`,
        displayName,
        status,
        vehicle: { id: `veh-${id}`, make: 'Skoda', model: displayName, year: 2022, plate: null, vin: null },
      }
    }

    function occupancyBooking(over: Record<string, unknown>) {
      return { ...mockBookings.data[0], ...over }
    }

    async function seedOccupancy(page: Page) {
      const now = Date.now()
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              fleetVehicle('captur', 'Captur', 'AVAILABLE'),
              fleetVehicle('scala', 'Scala', 'ON_LOAN'),
              fleetVehicle('polo', 'Polo', 'ON_LOAN'),
            ],
          }),
        })
      })
      await mockBookingsList(page, [
        occupancyBooking({
          id: 'b-polo',
          loanerVehicleId: 'polo',
          status: 'HANDED_OVER',
          plannedFrom: new Date(now - 6 * DAY).toISOString(),
          plannedTo: new Date(now - 2 * DAY).toISOString(),
          customerId: 'cust-polo',
          customer: { id: 'cust-polo', firstName: 'Paula', lastName: 'Polo', companyName: null },
        }),
        occupancyBooking({
          id: 'b-scala',
          loanerVehicleId: 'scala',
          status: 'HANDED_OVER',
          plannedFrom: new Date(now - DAY).toISOString(),
          plannedTo: new Date(now + DAY).toISOString(),
          customerId: 'cust-scala',
          customer: { id: 'cust-scala', firstName: 'Sven', lastName: 'Scala', companyName: null },
        }),
        occupancyBooking({
          id: 'b-captur',
          loanerVehicleId: 'captur',
          status: 'RESERVED',
          plannedFrom: new Date(now + DAY).toISOString(),
          plannedTo: new Date(now + 2 * DAY).toISOString(),
          customerId: 'cust-captur',
          customer: { id: 'cust-captur', firstName: 'Clara', lastName: 'Captur', companyName: null },
        }),
      ])
    }

    test('list shows customer, return date and next reservation, overdue first (de, desktop)', async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await seedOccupancy(page)
      await page.goto('/workshop/loaner-vehicles')

      const rows = page.locator('tbody tr')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toContainText('Polo')
      await expect(rows.nth(0).getByRole('link', { name: 'Paula Polo' })).toHaveAttribute('href', '/customers/cust-polo')
      await expect(rows.nth(0)).toContainText('überfällig seit 2 Tagen')
      await expect(rows.nth(0)).toContainText('Ausgeliehen')
      await expect(rows.nth(1)).toContainText('Captur')
      await expect(rows.nth(1)).toContainText('Clara Captur')
      await expect(rows.nth(1)).not.toContainText('überfällig')
      await expect(rows.nth(2)).toContainText('Scala')
      await expect(rows.nth(2).getByRole('link', { name: 'Sven Scala' })).toBeVisible()
      await expect(rows.nth(2)).not.toContainText('überfällig')
      await expect(page.getByRole('columnheader', { name: 'Nächste Reservierung' })).toBeVisible()
      await testInfo.attach('loaner-fleet-occupancy-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('phone cards show the same occupancy (de, 375px)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width: 375, height: 812 })
      await seedOccupancy(page)
      await page.goto('/workshop/loaner-vehicles')

      const cards = page.locator('[data-table-row="true"]')
      await expect(cards).toHaveCount(3)
      await expect(cards.nth(0)).toContainText('Polo')
      await expect(cards.nth(0)).toContainText('Bei Kunde')
      await expect(cards.nth(0)).toContainText('Paula Polo')
      await expect(cards.nth(0)).toContainText('Ausgeliehen')
      const linkBox = await cards.nth(0).getByRole('link', { name: 'Paula Polo' }).boundingBox()
      expect(linkBox?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(cards.nth(0)).toContainText('Zurück am')
      await expect(cards.nth(0)).toContainText('überfällig seit 2 Tagen')
      await expect(cards.nth(1)).toContainText('Captur')
      await expect(cards.nth(1)).toContainText('Nächste Reservierung')
      await expect(cards.nth(1)).toContainText('Clara Captur')
      await expect(cards.nth(2)).toContainText('Sven Scala')
      await testInfo.attach('loaner-fleet-occupancy-de-375', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('idle fleet without bookings shows no occupancy (empty state)', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await setupLoanerRoutes(page)
      await mockBookingsList(page, [])
      await page.goto('/workshop/loaner-vehicles')

      const row = page.locator('tbody tr').first()
      await expect(row).toContainText('Golf Ersatz')
      await expect(row.getByRole('link')).toHaveCount(0)
      await expect(row).not.toContainText('überfällig')
    })

    test('bookings request failure keeps the fleet list usable (error state)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
      })
      await page.goto('/workshop/loaner-vehicles')

      await expect(page.getByRole('cell', { name: 'Golf Ersatz', exact: true })).toBeVisible()
      await testInfo.attach('loaner-fleet-occupancy-bookings-error-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
  const tooLargeBody = (field: string, code: string) => ({
    statusCode: 400,
    code,
    message: [`${field} is too large`],
    field_issues: [{ field, code }],
  })

  test('AUT-2513: daily rate above the limit shows the field error, keeps the input, no toast (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1'), async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify(tooLargeBody('dailyRateCents', 'LOANER_DAILY_RATE_TOO_LARGE')),
      })
    })
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    const rate = page.getByRole('textbox', { name: 'Tagessatz' })
    await rate.fill('999999999')
    await page.getByRole('button', { name: 'Speichern' }).click()
    const alert = page.getByRole('alert').filter({ hasText: 'Tagessatz zu hoch (max. 1.000,00 €)' })
    await expect(alert).toBeVisible()
    await expect(rate).toHaveValue('999999999')
    await expect(rate).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await testInfo.attach('aut2513-daily-rate-too-large-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('AUT-2513: return amount above the limit shows the field error, keeps the input, no toast (de, 375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = trackBrowserErrors(page, 400)
    await setupReturnRoutes(page, costPreview, () => ({
      status: 400,
      body: tooLargeBody('feeCents', 'LOANER_FEE_TOO_LARGE'),
    }))
    await page.getByLabel('Betrag (€)').fill('999999999')
    await page.getByLabel('Grund').fill('Synthetischer Test')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    const alert = page.getByRole('alert').filter({ hasText: 'Betrag zu hoch (max. 100.000,00 €)' })
    await expect(alert).toBeVisible()
    await expect(page.getByLabel('Betrag (€)')).toHaveValue('999999999')
    await expect(page.getByLabel('Betrag (€)')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByLabel('Kilometerstand')).toHaveValue('15.100')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await alert.scrollIntoViewIfNeeded()
    await testInfo.attach('aut2513-return-fee-too-large-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('AUT-2513: return amount exactly on the limit is sent and saved (de, 1280px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    let returnBody: Record<string, unknown> | undefined
    await setupReturnRoutes(page, costPreview, (body) => {
      returnBody = body
      return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED', feeOutcome: 'ATTACHED' } }
    })
    await page.getByLabel('Betrag (€)').fill('100000')
    await page.getByLabel('Grund').fill('Synthetischer Test')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
    await expect.poll(() => returnBody?.feeCents).toBe(10_000_000)
    await expect(page.getByRole('alert').filter({ hasText: 'zu hoch' })).toHaveCount(0)
    await testInfo.attach('aut2513-return-fee-at-limit-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test.describe('AUT-2714: issued car keeps return and extend on the page', () => {
    const DAY_MS = 86_400_000
    const issued = () => ({
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      plannedFrom: new Date(Date.now() - DAY_MS).toISOString(),
      plannedTo: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
      handedOverAt: new Date(Date.now() - DAY_MS).toISOString(),
    })

    async function setupIssued(page: Page, bookings: unknown[] = [issued()]) {
      availabilityFree = false
      await setupLoanerRoutes(page)
      await mockBookingsList(page, bookings)
    }

    test('AUT-2714: the table row menu offers Rückgabe and Verlängern for the issued car (de, 1280px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await setupIssued(page)
      await page.goto('/workshop/loaner-vehicles')
      await page.getByRole('button', { name: 'Aktionen für Ersatzfahrzeug Golf Ersatz' }).click()
      await expect(page.getByRole('menuitem', { name: 'Verlängern' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Rückgabe' })).toBeVisible()
      await testInfo.attach('aut2714-row-menu-return-extend-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('menuitem', { name: 'Rückgabe' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
    })

    test('AUT-2714: Cmd+K on the focused row offers Rückgabe and Verlängern (de, 1280px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await setupIssued(page)
      await page.goto('/workshop/loaner-vehicles')
      // The palette acts on the focused fleet row.
      await page.getByRole('cell', { name: 'Golf Ersatz', exact: true }).click()
      await page.keyboard.press('Control+k')
      const palette = page.getByRole('dialog', { name: 'Globale Suche' })
      await expect(palette.getByRole('option', { name: /^Ersatzfahrzeug zurücknehmen/ })).toBeVisible()
      await palette.getByRole('option', { name: /^Ersatzfahrzeug-Protokoll/ }).scrollIntoViewIfNeeded()
      await expect(palette.getByRole('option', { name: /^Ersatzfahrzeug-Leihe verlängern/ })).toBeInViewport({ ratio: 1 })
      await expect(palette.getByRole('option', { name: /^Ersatzfahrzeug zurücknehmen/ })).toBeInViewport({ ratio: 1 })
      await testInfo.attach('aut2714-palette-return-extend-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('AUT-2714: a role without the permissions sees neither action on the row (de, 375px)', async ({ page }, testInfo) => {
      await page.addInitScript(() =>
        window.localStorage.setItem(
          'e2e-permissions-override',
          JSON.stringify(['loaner.vehicle.read', 'loaner.booking.read', 'loaner.vehicle.availability.read']),
        ),
      )
      await page.setViewportSize({ width: 375, height: 812 })
      await setupIssued(page)
      await page.goto('/workshop/loaner-vehicles')
      await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'Golf Ersatz' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Rückgabe' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Verlängern' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Aktionen für Ersatzfahrzeug Golf Ersatz' })).toHaveCount(0)
      await page.locator('[data-table-row="true"]').filter({ hasText: 'Golf Ersatz' }).scrollIntoViewIfNeeded()
      await testInfo.attach('aut2714-read-only-no-return-extend-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('AUT-2714: an issued car is never without a way to return it, a reserved one has none (anti-criterion, de, 1280px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await setupIssued(page)
      await page.goto('/workshop/loaner-vehicles')
      await page.getByRole('button', { name: 'Aktionen für Ersatzfahrzeug Golf Ersatz' }).click()
      await expect(page.getByRole('menuitem', { name: 'Rückgabe' })).toBeVisible()
      await testInfo.attach('aut2714-issued-has-return-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Escape')

      await page.unroute(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'))
      await mockBookingsList(page, mockBookings.data)
      await page.reload()
      await page.getByRole('button', { name: 'Aktionen für Ersatzfahrzeug Golf Ersatz' }).click()
      await expect(page.getByRole('menuitem', { name: 'Rückgabe' })).toHaveCount(0)
      await testInfo.attach('aut2714-reserved-no-return-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test.describe('AUT-3978: implausible return reading and correction of the last return', () => {
    const lastReturn = {
      ...mockBookings.data[0],
      status: 'RETURNED',
      odometerOut: 10000,
      odometerIn: 101000,
      fuelOut: 80,
      fuelIn: 50,
      damageNotesIn: null,
      handedOverAt: '2026-10-10T09:00:00.000Z',
      returnedAt: '2026-10-11T08:00:00.000Z',
    }
    const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

    async function shot(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
      await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
    }

    async function setupCorrection(
      page: Page,
      booking: unknown,
      onCorrect: (body: Record<string, unknown>) => { status: number; body: unknown } = () => ({ status: 201, body: lastReturn }),
    ) {
      await page.setViewportSize({ width: 375, height: 812 })
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/loaner-1/last-return'), (route) =>
        route.fulfill(json(200, { booking })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return-correction'), (route) => {
        const result = onCorrect(route.request().postDataJSON() as Record<string, unknown>)
        return route.fulfill(json(result.status, result.body))
      })
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByRole('button', { name: 'Rückgabe korrigieren' }).click()
    }

    test('101.000 km in 3 days asks before saving and sends the confirmation (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const problems = trackBrowserErrors(page, 0)
      let returnBody: Record<string, unknown> | undefined
      await setupReturnRoutes(page, costPreview, (body) => {
        returnBody = body
        return { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED' } }
      })
      await page.getByLabel('Kilometerstand').fill('106000')
      const confirm = page.getByRole('checkbox', { name: '91.000 km in 3 Tagen, stimmt das?' })
      await expect(confirm).not.toBeChecked()
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      await expect(page.getByText('Bitte bestätigen, dass der Stand stimmt')).toBeVisible()
      expect(returnBody).toBeUndefined()
      await confirm.scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'loaner-return-jump-unconfirmed-de-375')

      await confirm.check()
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      await expect.poll(() => returnBody).toMatchObject({ odometerIn: 106000, confirmOdometerJump: true })
      expect(problems).toEqual([])
    })

    test('a confirmation the server asks for is offered in the dialog (error state, de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const bodies: Record<string, unknown>[] = []
      await setupReturnRoutes(page, costPreview, (body) => {
        bodies.push(body)
        return body.confirmOdometerJump
          ? { status: 201, body: { ...mockBookings.data[0], status: 'RETURNED' } }
          : { status: 409, body: { statusCode: 409, code: 'LOANER_ODOMETER_IN_CONFIRM_REQUIRED', drivenKm: '1100', days: '1' } }
      })
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      const confirm = page.getByRole('checkbox', { name: /1\.100 km in 1 Tag/ })
      await confirm.scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'loaner-return-jump-server-de-375')
      await confirm.check()
      await page.getByRole('button', { name: 'Rückgabe speichern' }).click()
      await expect.poll(() => bodies.at(-1)).toMatchObject({ confirmOdometerJump: true })
    })

    test('101000 is corrected to 10100 with a reason, then the car is handed over again (de, 375px)', async ({ page }, testInfo) => {
      const problems = trackBrowserErrors(page, 0)
      let correctionBody: Record<string, unknown> | undefined
      let handOverBody: Record<string, unknown> | undefined
      const note = '✎ 11.10.2026 10:15 · km 101000 → 10100 · Eine Null zu viel'
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'), (route) => {
        handOverBody = route.request().postDataJSON() as Record<string, unknown>
        return route.fulfill(json(201, { ...mockBookings.data[0], status: 'HANDED_OVER' }))
      })
      await setupCorrection(page, lastReturn, (body) => {
        correctionBody = body
        return { status: 201, body: { ...lastReturn, odometerIn: 10100, notes: note } }
      })
      const dialog = page.getByRole('dialog', { name: 'Rückgabe korrigieren' })
      await expect(dialog.getByLabel('Kilometerstand')).toHaveValue('101.000')
      const save = dialog.getByRole('button', { name: 'Korrektur speichern' })
      await expect(save).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText('Grund fehlt')
      await shot(page, testInfo, 'loaner-correction-prefilled-de-375')

      await dialog.getByLabel('Kilometerstand').fill('10100')
      await dialog.getByRole('radio', { name: '¾' }).click()
      await dialog.getByLabel('Grund *').fill('Eine Null zu viel')
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await expect(dialog.getByText('Neue Zeiten rechnen offene Kosten neu. Rechnungen bleiben.')).toBeVisible()
      await save.scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'loaner-correction-filled-de-375')
      await mockLastOdometer(page, { odometer: 10100, recordedAt: lastReturn.returnedAt })
      await save.click()
      await expectMountedToast(page, 'Rückgabe korrigiert')
      expect(correctionBody).toMatchObject({ odometerIn: 10100, fuelIn: 75, reason: 'Eine Null zu viel' })
      expect(correctionBody).not.toHaveProperty('confirmOdometerJump')

      await page.getByRole('button', { name: 'Übergabe' }).click()
      await expect(page.getByLabel('Kilometerstand')).toHaveValue('10.100')
      await page.getByLabel('Kilometerstand').fill('10150')
      await page.getByRole('radio', { name: '¾' }).click()
      await page.getByLabel('Führerschein geprüft').check()
      await page.getByLabel('Ohne Ablaufdatum').check()
      await shot(page, testInfo, 'loaner-correction-next-handover-de-375')
      await page.getByRole('button', { name: 'Übergabe speichern' }).click()
      await expect.poll(() => handOverBody).toMatchObject({ odometerOut: 10150 })
      expect(problems).toEqual([])
    })

    test('the old value stays visible in the booking history (de, 375px)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await setupLoanerRoutes(page)
      await mockBookingsList(page, [{ ...lastReturn, odometerIn: 10100, notes: 'km 101000 → 10100 · Eine Null zu viel' }])
      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      const note = page.getByTestId('loaner-note-booking-1')
      await expect(note).toContainText('km 101000 → 10100')
      await note.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await shot(page, testInfo, 'loaner-correction-history-de-375')
    })

    test('a vehicle without a return shows the empty state (de, 375px)', async ({ page }, testInfo) => {
      await setupCorrection(page, null)
      await expect(page.getByText('Noch keine Rückgabe vorhanden')).toBeVisible()
      await shot(page, testInfo, 'loaner-correction-empty-de-375')
    })

    test('a rejected correction keeps the dialog open and says why (error state, de, 375px)', async ({ page }, testInfo) => {
      await setupCorrection(page, lastReturn, () => ({
        status: 409,
        body: { statusCode: 409, code: 'LOANER_RETURN_NOT_CORRECTABLE' },
      }))
      const dialog = page.getByRole('dialog', { name: 'Rückgabe korrigieren' })
      await dialog.getByLabel('Grund *').fill('Tippfehler')
      await dialog.getByRole('button', { name: 'Korrektur speichern' }).click()
      await expectMountedToast(page, 'Nur die letzte Rückgabe ist korrigierbar')
      await expect(dialog).toBeVisible()
      await shot(page, testInfo, 'loaner-correction-rejected-de-375')
    })
  })
})
