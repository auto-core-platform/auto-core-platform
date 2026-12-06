import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'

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

  test.beforeEach(() => {
    availabilityFree = true
  })

  async function setupLoanerRoutes(page: import('@playwright/test').Page) {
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

  test('Loaner page renders fleet table and create action', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Ersatzfahrzeug')

    await setupLoanerRoutes(page)
    await corePage.navigate('/workshop/loaner-vehicles')

    await expect(page.getByRole('heading', { name: 'Ersatzfahrzeuge', exact: true })).toBeVisible()
    await expect(corePage.createButton).toBeVisible()
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Golf Ersatz' })).toBeVisible()
  })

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

  test('preselects fleet vehicle from query parameter', async ({ page }) => {
    await setupLoanerRoutes(page)
    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')

    await expect(page.getByText('Buchungen · Golf Ersatz')).toBeVisible()
    await expect(page.getByText('Pilot Customer')).toBeVisible()
  })

  test('hand-over sends licence-checked payload', async ({ page }) => {
    let handOverBody: Record<string, unknown> | undefined
    await setupLoanerRoutes(page)
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/hand-over'),
      async (route) => {
        handOverBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            ...mockBookings.data[0],
            status: 'HANDED_OVER',
            driverLicenceChecked: true,
          }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Übergabe' }).click()
    await page.getByLabel('Kilometerstand').fill('15000')
    await page.getByLabel('Tankfüllung (%)').fill('80')
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()
    expect(handOverBody).toBeUndefined()
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()

    await expect.poll(() => handOverBody?.driverLicenceChecked).toBe(true)
    expect(handOverBody).toMatchObject({
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
    })
  })

  test('return sends odometer payload', async ({ page }) => {
    let returnBody: Record<string, unknown> | undefined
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
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [handedOver] }),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings/booking-1/return'),
      async (route) => {
        returnBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ ...handedOver, status: 'RETURNED' }),
        })
      },
    )

    await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
    await page.getByRole('button', { name: 'Rückgabe' }).click()
    await page.getByLabel('Kilometerstand').fill('15100')
    await page.getByLabel('Tankfüllung (%)').fill('70')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()

    await expect.poll(() => returnBody?.odometerIn).toBe(15100)
    expect(returnBody).toMatchObject({ odometerIn: 15100, fuelIn: 70 })
  })

  for (const viewport of [
    { name: 'de-1280', width: 1280, height: 800 },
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
      await page.getByRole('dialog').getByLabel('Geplant von').fill('2026-12-07T08:00')
      await page.getByRole('dialog').getByLabel('Geplant bis').fill('2026-12-07T17:00')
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
    test(`free vehicle is booked from the availability view in few clicks (${viewport.name})`, async ({ page }, testInfo) => {
      let bookingBody: Record<string, unknown> | undefined
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await setupLoanerRoutes(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback()
          return
        }
        bookingBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ ...mockBookings.data[0], id: 'booking-new' }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers*'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], meta: { total: 0 } }),
        })
      })
      await page.goto('/workshop/loaner-vehicles')

      await page.getByRole('radio', { name: 'Morgen' }).click()
      const row = page.getByTestId('availability-row-loaner-1')
      await expect(row.getByText('Frei', { exact: true })).toBeVisible()
      await testInfo.attach(`loaner-availability-free-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('button', { name: 'Golf Ersatz buchen' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      const from = await page.getByRole('dialog').getByLabel('Geplant von').inputValue()
      const to = await page.getByRole('dialog').getByLabel('Geplant bis').inputValue()
      expect(from.endsWith('T08:00')).toBe(true)
      expect(to.endsWith('T17:00')).toBe(true)
      expect(bookingBody).toBeUndefined()
      await testInfo.attach(`loaner-availability-booking-prefilled-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('booked vehicle shows who and until when, without a Buchen button', async ({ page }, testInfo) => {
    availabilityFree = false
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLoanerRoutes(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback()
        return
      }
      const tomorrow = new Date()
      tomorrow.setDate(tomorrow.getDate() + 1)
      tomorrow.setHours(8, 30, 0, 0)
      const end = new Date(tomorrow)
      end.setHours(19, 0, 0, 0)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              ...mockBookings.data[0],
              plannedFrom: tomorrow.toISOString(),
              plannedTo: end.toISOString(),
            },
          ],
        }),
      })
    })
    await page.goto('/workshop/loaner-vehicles')

    const row = page.getByTestId('availability-row-loaner-1')
    await expect(row.getByText(/Belegt: Pilot Customer bis/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Golf Ersatz buchen' })).toHaveCount(0)
    await testInfo.attach('loaner-availability-busy-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('availability request failure shows an error', async ({ page }, testInfo) => {
    await setupLoanerRoutes(page)
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/loaner-vehicles/availability'),
      async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'boom' }),
        })
      },
    )
    await page.goto('/workshop/loaner-vehicles')
    await expect(page.getByText('Verfügbarkeit konnte nicht geladen werden.')).toBeVisible()
    await testInfo.attach('loaner-availability-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
