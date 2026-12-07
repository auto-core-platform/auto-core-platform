import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLES } from './helpers/de-vehicles'

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const VEHICLE_ID = 'veh-pickerl-unknown-1'

const SESSION = {
  userId: 'user-1',
  email: 'admin@example.com',
  activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
  activeRole: 'ADMIN',
  activeSiteId: null,
  memberships: [],
  locale: 'de',
  effectiveLocale: 'de',
  defaultLocale: 'de',
  formatLocale: 'de-AT',
  effectiveCapabilities: null,
}

/** Centers the Pickerl section so the fixed phone bottom nav does not cover it, and returns it for an element screenshot. */
async function pickerlSectionInView(page: Page) {
  const section = page.getByTestId('pickerl-section')
  await section.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return section
}

const FIRST_REGISTRATION_WARNING = {
  code: 'FIRST_REGISTRATION_MISSING',
  message: 'First registration missing and no inspection recorded — due date cannot be calculated.',
}

async function mockVehicle(
  page: Page,
  pickerlDue: unknown,
  inspections: unknown[],
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) => route.fulfill(json(SESSION)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), (route) =>
    route.fulfill(
      json({
        id: VEHICLE_ID,
        vin: 'WAUZZZ8V1GA000002',
        make: 'Audi',
        model: 'A3',
        year: 2018,
        license_plate: 'W-54321X',
        status: 'ACTIVE',
        first_registration_date: null,
        pickerl_due: pickerlDue,
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) =>
    route.fulfill(json({ data: [], suggested_bill_to: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/inspection-records`), (route) =>
    route.fulfill(json(inspections)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`), (route) =>
    route.fulfill(json(null)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
    route.fulfill(json({ data: [] })),
  )
}

test.describe('AUT-1267: Pickerl ohne Erstzulassung', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN neither Erstzulassung nor inspection exist THEN Unbekannt shows the reason', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      {
        due_month: null,
        status: 'UNKNOWN',
        rule_id: 'm1-legacy-pre-2027',
        warnings: [FIRST_REGISTRATION_WARNING],
      },
      [],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByTestId('pickerl-due-month')).toHaveText(DE_VEHICLES.pickerlSection.unknownMonth)
    await expect(section.getByText(DE_VEHICLES.pickerlSection.missingFirstRegistration)).toBeVisible()
    await expect(page.getByRole('button', { name: DE_VEHICLES.pickerlSection.warningsInfoAria })).toHaveCount(0)
    await testInfo.attach('pickerl-unknown-first-registration-missing-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN an inspection exists without Erstzulassung THEN the due month is shown', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      {
        due_month: '2027-05',
        status: 'OK',
        rule_id: 'm1-legacy-pre-2027',
        warnings: [],
      },
      [
        {
          id: 'rec-1',
          inspected_on: '2026-05-10',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 5,
          source: 'MANUAL',
          station_name: null,
        },
      ],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByTestId('pickerl-due-month')).toHaveText('05/2027')
    await expect(section.getByText(DE_VEHICLES.pickerlSection.missingFirstRegistration)).toHaveCount(0)
    await testInfo.attach('pickerl-due-from-inspection-without-first-registration-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })
})
