import type { Page, Route } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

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

type PickerlVehicleDetailMock = {
  vehicleId: string
  pickerlDue: unknown
  /** UI and session language; defaults to `de`. */
  locale?: 'de' | 'en'
  inspections?: unknown[]
  firstRegistrationDate?: string | null
  /** Handler of `GET /api/vehicles/:id/pickerl-open-order`; defaults to "no open order" (JSON null). */
  openOrder?: (route: Route) => Promise<void>
}

/** Mocks the session and everything `/vehicles/:id` loads so the Pickerl block can be tested in isolation. */
export async function mockPickerlVehicleDetail(page: Page, mock: PickerlVehicleDetailMock) {
  const { vehicleId } = mock
  const locale = mock.locale ?? 'de'
  if (locale !== 'de') {
    await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), locale)
  }
  const api = (path: string) => AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}${path}`)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) => route.fulfill(json({ ...SESSION, locale, effectiveLocale: locale })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json([])))
  await page.route(api(''), (route) =>
    route.fulfill(
      json({
        id: vehicleId,
        vin: 'WAUZZZ8V1GA000002',
        make: 'Audi',
        model: 'A3',
        year: 2018,
        license_plate: 'W-54321X',
        status: 'ACTIVE',
        first_registration_date: mock.firstRegistrationDate ?? null,
        pickerl_due: mock.pickerlDue,
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
      }),
    ),
  )
  await page.route(api('/parties'), (route) => route.fulfill(json({ data: [], suggested_bill_to: null })))
  await page.route(api('/inspection-records'), (route) => route.fulfill(json(mock.inspections ?? [])))
  await page.route(api('/pickerl-open-order'), mock.openOrder ?? ((route) => route.fulfill(json(null))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
    route.fulfill(json({ data: [] })),
  )
}

/** Centers the Pickerl section so the fixed phone bottom nav does not cover it, and returns it for an element screenshot. */
export async function pickerlSectionInView(page: Page) {
  const section = page.getByTestId('pickerl-section')
  await section.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return section
}
