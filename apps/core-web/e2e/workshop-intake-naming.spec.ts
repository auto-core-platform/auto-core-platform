import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1966: one term for the intake in menu, heading and tab title; the action reads "Annehmen". */
const COPY = {
  de: { term: 'Annahme', orders: 'Werkstattaufträge', search: 'FIN, Kennzeichen, Kunde', accept: 'Annehmen' },
  en: { term: 'Intake', orders: 'Workshop Orders', search: 'VIN, plate, customer', accept: 'Accept' },
} as const

const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0001966', plate: 'W-1966',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster' },
      },
    ],
    customers: [],
  },
}

async function open(page: Page, locale: keyof typeof COPY, width: number, height: number) {
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), locale)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), [
    'customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create',
  ])
  await page.setViewportSize({ width, height })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill({ json: { timezone: 'Europe/Vienna' } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: SEARCH_RESULT }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
    route.fulfill({ json: { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] } }),
  )
  await page.goto('/workshop/intake')
}

for (const locale of ['de', 'en'] as const) {
  for (const [width, height] of [[1280, 800], [375, 800]] as const) {
    test(`WHEN the advisor opens the intake THEN menu, heading and tab title all say ${COPY[locale].term} (${locale}-${width})`, async ({ page }, testInfo) => {
      const copy = COPY[locale]
      const errors = trackErrors(page)
      await open(page, locale, width, height)
      await expect(page.getByRole('heading', { name: copy.term, exact: true })).toBeVisible()
      await expect(page).toHaveTitle(new RegExp(copy.term))
      if (width > 400) {
        const sidebar = page.locator('[data-sidebar="sidebar"]')
        await expect(sidebar.getByRole('link', { name: copy.term, exact: true })).toHaveAttribute('aria-current', 'page')
        await expect(sidebar.getByRole('link', { name: copy.orders, exact: true })).not.toHaveAttribute('aria-current', 'page')
      }
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1966-intake-naming-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the advisor searches a vehicle THEN the action reads ${COPY[locale].accept} (${locale}-${width})`, async ({ page }, testInfo) => {
      const copy = COPY[locale]
      const errors = trackErrors(page)
      await open(page, locale, width, height)
      await page.getByPlaceholder(copy.search).fill('W-1966')
      await expect(page.getByText('Skoda Octavia')).toBeVisible()
      await expect(page.getByRole('button', { name: copy.accept, exact: true })).toBeVisible()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1966-intake-accept-button-${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
}
