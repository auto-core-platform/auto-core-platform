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
  }

  test('Loaner page renders fleet table and create action', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Ersatzfahrzeug')

    await setupLoanerRoutes(page)
    await corePage.navigate('/workshop/loaner-vehicles')

    await expect(page.getByRole('heading', { name: 'Ersatzfahrzeuge', exact: true })).toBeVisible()
    await expect(corePage.createButton).toBeVisible()
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.getByText('Golf Ersatz')).toBeVisible()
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
      await page.getByLabel('Geplant von').fill('2026-12-07T08:00')
      await page.getByLabel('Geplant bis').fill('2026-12-07T17:00')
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

  test.describe('extend a handed-over booking', () => {
    test.use({ locale: 'de-AT', timezoneId: 'Europe/Vienna' })

    const handedOver = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      odometerOut: 15000,
      fuelOut: 80,
      driverLicenceChecked: true,
      handedOverAt: '2026-10-10T09:00:00.000Z',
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
      await page.getByRole('button', { name: 'Verlängern' }).click()
      await page.getByRole('button', { name: '+1 Tag' }).click()
      await testInfo.attach('extend-dialog-plus-one-day-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click()

      await expect.poll(() => patchBody?.plannedTo).toBe('2026-10-13T18:00:00.000Z')
      expect(Object.keys(patchBody ?? {})).toEqual(['plannedTo'])
      await expect(page.getByRole('dialog')).toHaveCount(0)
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
            conflict: {
              customerLabel: 'Next Customer',
              plannedFrom: '2026-10-13T08:00:00.000Z',
              plannedTo: '2026-10-15T18:00:00.000Z',
            },
          }),
        })
      })

      await page.goto('/workshop/loaner-vehicles?vehicle=loaner-1')
      await page.getByText('Überfällige Rückgaben').locator('xpath=../..').getByRole('button', { name: 'Verlängern' }).click()
      await page.getByRole('button', { name: '+1 Tag' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Verlängern' }).click()

      await expect(page.getByRole('alert').filter({ hasText: 'Überschneidung mit Next Customer' })).toBeVisible()
      await testInfo.attach('extend-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
})
