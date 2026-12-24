import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-2407: "Annehmen" can set an optional appointment; the API gets a start/end pair. */
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-12345AB',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      },
    ],
    customers: [],
  },
}

const COPY = {
  de: { search: 'FIN, Kennzeichen, Kunde', odometer: 'Kilometerstand (km)', fuel: 'Tankfüllung (%)', appointment: 'Termin ab (optional)', appointmentTime: 'Termin ab: Uhrzeit', later: 'Später am Tablet', create: 'Auftrag anlegen' },
  en: { search: 'VIN, plate, customer', odometer: 'Odometer (km)', fuel: 'Fuel level (%)', appointment: 'Appointment from (optional)', appointmentTime: 'Appointment from: time', later: 'Later on tablet', create: 'Create Order' },
} as const

test.describe('AUT-2407: Annahme setzt optional einen Termin', () => {
  for (const locale of ['de', 'en'] as const) {
    for (const [width, height] of [[1280, 800], [375, 800]]) {
      test(`WHEN the advisor enters an appointment start THEN the order is created with start and end (${locale}-${width})`, async ({ page }, testInfo) => {
        const copy = COPY[locale]
        const errors = trackErrors(page)
        let body: Record<string, unknown> | null = null
        await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale)
        await page.setViewportSize({ width, height })
        await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), [
          'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
        ])
        await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
        await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
        await mockScopeContextHandshake(page)
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
        await mockEmptyLastOdometer(page)
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
          if (route.request().method() !== 'POST') {
            return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } })
          }
          body = route.request().postDataJSON()
          return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: 'order-aut2407', order_number: 'WO-2026-0011' }) })
        })
        await page.route(/\/api\/workshop\/orders\?/, (route) =>
          route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 0 } } }),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: SEARCH_RESULT.data.vehicles[0] }))
        await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
        await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/notices'), (route) => route.fulfill({ json: [] }))
        await page.goto('/workshop/intake')
        await page.getByPlaceholder(copy.search).fill('W-12345AB')
        await page.getByRole('button', { name: locale === 'de' ? 'Annehmen' : 'Accept', exact: true }).first().click()
        const dialog = page.getByRole('dialog')
        await dialog.getByLabel(copy.odometer).fill('87450')
        await dialog.getByLabel(copy.fuel).fill('25')
        const field = dialog.getByLabel(copy.appointment)
        await field.scrollIntoViewIfNeeded()
        await field.fill('10.06.2099')
        const time = dialog.getByLabel(copy.appointmentTime)
        await time.fill('09:00')
        await expect(field).toHaveValue('10.06.2099')
        await expect(time).toHaveValue('09:00')
        await testInfo.attach(`aut-2407-appointment-field-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        // AUT-2836: a future appointment is a planned order; there is no check-in to defer.
        await expect(dialog.getByRole('button', { name: copy.later, exact: true })).toHaveCount(0)
        await dialog.getByRole('button', { name: copy.create, exact: true }).click()
        await expect.poll(() => body).not.toBeNull()
        // 09:00 Vienna summer time = 07:00Z; no pickup promised, so the default 60 minutes apply.
        expect(body).toMatchObject({ status: 'SCHEDULED', scheduledStartAt: '2099-06-10T07:00:00.000Z', scheduledEndAt: '2099-06-10T08:00:00.000Z' })
        expect(errors).toEqual([])
      })
    }
  }
})
