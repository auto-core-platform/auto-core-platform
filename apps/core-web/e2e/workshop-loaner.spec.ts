import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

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
  test('hand-over on a vehicle still on loan names the cause (AUT-1995)', async ({ page }, testInfo) => {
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
    await page.getByLabel('Tankfüllung (%)').fill('80')
    await page.getByLabel('Führerschein geprüft').check()
    await page.getByRole('button', { name: 'Übergabe speichern' }).click()

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'noch auf einer anderen Buchung verliehen' })
    await expect(toast).toBeVisible()
    await expect(page.getByText('Die Anfrage steht im Konflikt mit dem aktuellen Stand.')).toHaveCount(0)
    await testInfo.attach('loaner-handover-on-loan-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('return below the handover reading names the minimum odometer (AUT-1995)', async ({ page }, testInfo) => {
    const handedOver = {
      ...mockBookings.data[0],
      status: 'HANDED_OVER',
      odometerOut: 18450,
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
    await page.getByRole('button', { name: 'Rückgabe' }).click()
    await page.getByLabel('Kilometerstand').fill('18000')
    await page.getByLabel('Tankfüllung (%)').fill('70')
    await page.getByRole('button', { name: 'Rückgabe speichern' }).click()

    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: 'mindestens 18450 sein' }),
    ).toBeVisible()
    await testInfo.attach('loaner-return-odometer-minimum-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
