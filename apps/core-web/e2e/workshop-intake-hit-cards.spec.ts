import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import { createMockListResponse } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const LAST_VISIT = { date: '2026-05-02T08:00:00.000Z', odometer: 120500 }
const OWNER = { id: 'cus-1', first_name: 'Anna', last_name: 'Huber', email: 'anna.huber@example.com', phone: '+43 660 1234567', block_level: 'NONE' }

const SEARCH = {
  data: {
    vehicles: [
      { id: 'veh-1', year: 2020, make: 'VW', model: 'Golf', vin: 'WVWZZZAUZLP000001', plate: 'W-12345A', customer: OWNER, active_order: null, last_visit: LAST_VISIT },
      { id: 'veh-2', year: 2018, make: 'Skoda', model: 'Fabia', vin: 'TMBJJ7NE0L0000002', plate: '', customer: null, active_order: null, last_visit: null },
    ],
    customers: [{ ...OWNER, vehicles: [
      { id: 'veh-1', year: 2020, make: 'VW', model: 'Golf', vin: 'WVWZZZAUZLP000001', plate: 'W-12345A', active_order: null, last_visit: LAST_VISIT },
      { id: 'veh-3', year: 2015, make: 'Audi', model: 'A3', vin: 'WAUZZZ8P0FA000003', plate: '', active_order: null, last_visit: null },
    ] }],
  },
  meta: { total: 3, page: 1, limit: 100, totalPages: 1 },
}

async function openIntake(page: Page, search: unknown) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
  await mockJson(page, '/api/workshop/search', search)
  await new AutoCorePage(page, '').navigate('/workshop/intake')
}

test.describe('AUT-1964: Trefferkarten der Annahme-Suche', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('customer card shows tappable phone, email and vehicle count; vehicle card leads with the plate and last visit', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, SEARCH)
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Huber')

    const phoneLinks = page.getByTestId('intake-phone-link')
    await expect(phoneLinks.first()).toHaveAttribute('href', 'tel:+43 660 1234567')
    await expect(page.getByRole('link', { name: 'anna.huber@example.com' })).toHaveAttribute('href', 'mailto:anna.huber@example.com')
    await expect(page.getByTestId('intake-vehicle-count')).toHaveText('2 Fahrzeuge')
    await expect(page.getByText('Letzter Besuch: 02.05.2026 · 120.500 km').first()).toBeVisible()
    const box = await phoneLinks.first().boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-hit-cards-customer-phone-last-visit-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('empty plate shows the placeholder instead of an empty "Kennzeichen:"', async ({ page }, testInfo) => {
    await openIntake(page, SEARCH)
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Fabia')

    await expect(page.getByText(deWorkshop.intakeDashboard.noPlate).first()).toBeVisible()
    await expect(page.getByText('Kennzeichen:')).toHaveCount(0)
    await expect(page.getByText('W-12345A').first()).toBeVisible()
    await testInfo.attach('intake-hit-cards-no-plate-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('AUT-3687: a company hit leads with the company name and shows the contact person below', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const company = { ...OWNER, type: 'COMPANY', company_name: 'Leitner Bau GmbH', first_name: 'Karin', last_name: 'Leitner' }
    await openIntake(page, {
      data: {
        vehicles: [{ ...SEARCH.data.vehicles[0], customer: company }],
        customers: [{ ...company, vehicles: [] }],
      },
      meta: SEARCH.meta,
    })
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Leitner Bau')

    await expect(page.getByText('Leitner Bau GmbH', { exact: true })).toBeVisible()
    await expect(page.getByTestId('intake-contact-person')).toHaveText(['Karin Leitner', 'Karin Leitner'])
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-hit-cards-company-contact-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('empty search keeps the no-results state without hit cards', async ({ page }, testInfo) => {
    await openIntake(page, { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 100, totalPages: 0 } })
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('zzzz')
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toBeVisible()
    await expect(page.getByTestId('intake-phone-link')).toHaveCount(0)
    await testInfo.attach('intake-hit-cards-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-3924: a mistyped plate shows the similar car under "Meinten Sie" above registering a new one', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, {
      data: { vehicles: [], customers: [], suggestions: { vehicles: [SEARCH.data.vehicles[0]], customers: [] } },
      meta: { total: 0, page: 1, limit: 100, totalPages: 0 },
    })
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('W12345B')

    const heading = page.getByRole('heading', { name: deWorkshop.intakeDashboard.didYouMean })
    const register = page.getByRole('button', { name: deWorkshop.intakeDashboard.registerNew })
    await expect(page.getByText('W-12345A').first()).toBeVisible()
    await expect(register).toBeVisible()
    const headingBox = await heading.boundingBox()
    const registerBox = await register.boundingBox()
    expect(headingBox!.y).toBeLessThan(registerBox!.y)
    expect(registerBox!.height).toBeGreaterThanOrEqual(44)
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-search-did-you-mean-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
