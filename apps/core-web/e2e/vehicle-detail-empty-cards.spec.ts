import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

const LOCALES = [
  { language: 'de', copy: deVehicles, nova: ['Vorschau-Modus', 'EU-M1-Gebrauchtimport 2024', 'NoVA-Vorschau'] },
  { language: 'en', copy: enVehicles, nova: ['Preview mode', 'EU M1 used import 2024', 'NoVA preview'] },
] as const

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const SESSION = {
  userId: 'user-1',
  email: 'admin@example.invalid',
  activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
  activeRole: 'ADMIN',
  activeSiteId: null,
  memberships: [],
  locale: 'de',
  effectiveLocale: 'de',
  defaultLocale: 'de',
  formatLocale: 'de-AT',
  // nova on: the preview used to render on every vehicle page with this capability.
  effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true },
}

type Options = { openDueDates?: unknown[]; sales?: unknown[]; parties?: unknown[]; role?: string }

async function openVehicle(page: Page, language: string, width: number, options: Options = {}) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  if (options.role) await page.addInitScript((role) => window.localStorage.setItem('e2e-active-role', role), options.role)
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
  const customer = createMockCustomer({ id: 'cust-1', first_name: 'Andrea', last_name: 'Steiner' })
  const vehicle = {
    ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-2488' }),
    first_registration_date: null,
    open_due_dates: options.openDueDates ?? [],
    sales: options.sales ?? [],
    sales_orders: [], workshop_orders: [], invoices: [],
    customer,
    pickerl_due: { due_month: null, status: 'UNKNOWN', rule_id: 'm1-legacy-pre-2027', warnings: [], last_inspected_on: null },
  }
  const quiet: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/inspection-source-connections', { data: [] }],
    [`/api/vehicles/${vehicle.id}/inspection-records`, []],
    [`/api/vehicles/${vehicle.id}/notices`, { data: [] }],
    [`/api/vehicles/${vehicle.id}/pickerl-open-order`, null],
    [`/api/tyre-sets/by-vehicle/${vehicle.id}`, []],
    [`/api/tyre-sets/by-customer/${customer.id}`, []],
  ]
  for (const [path, body] of quiet) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) => route.fulfill(json({ ...SESSION, activeRole: options.role ?? SESSION.activeRole })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/parties`), (route) =>
    route.fulfill(json({ data: options.parties ?? [], suggested_bill_to: null })),
  )
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByTestId('vehicle-customer-link')).toBeVisible()
}

function historyLabel(copy: { parties: { historyToggle: string } }, count: number) {
  return copy.parties.historyToggle.replace('{{count}}', String(count))
}

async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
}

test.describe('Vehicle detail shows only cards with content (AUT-2488)', () => {
  for (const { language, copy, nova } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN a stock vehicle has no due dates, no warranty data, no history THEN no empty card, no dead Verlauf, no NoVA preview (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width)

      await expect(page.getByText(copy.pickerlSection.missingFirstRegistration, { exact: true })).toBeVisible()
      await expect(page.getByText(copy.openDueDates.title, { exact: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: copy.gewaehrleistungSection.title })).toHaveCount(0)
      await expect(page.getByRole('button', { name: historyLabel(copy, 0) })).toHaveCount(0)
      for (const text of nova) await expect(page.getByText(text)).toHaveCount(0)
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`aut-2488-vehicle-no-empty-cards-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN the vehicle has an open due date and a completed sale THEN both cards show (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width, {
        openDueDates: [{ id: 'due-1', title: 'Service', due_date: '2030-11-30', due_mileage: null, external_ref: null, source: 'MANUAL' }],
        sales: [{ id: 'sale-1', sale_number: 'VS-1', status: 'INVOICED', vehicle_id: 'v', customer_id: 'cust-1', sale_price: 12000, buyer_is_consumer: false }],
      })

      await expect(page.getByText(copy.openDueDates.title, { exact: true })).toBeVisible()
      await expect(page.getByText('Service', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: copy.gewaehrleistungSection.title })).toBeVisible()
      await expectNoHorizontalScroll(page)
      await page.getByRole('heading', { name: copy.gewaehrleistungSection.title }).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2488-vehicle-cards-with-content-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN a read-only role opens a vehicle whose only party is the customer THEN no empty Beteiligte card shows (${language} ${width})`, async ({ page }, testInfo) => {
      const owner = createMockCustomer({ id: 'cust-1', first_name: 'Andrea', last_name: 'Steiner' })
      await openVehicle(page, language, width, {
        role: 'DEMO',
        parties: [{
          id: 'party-owner', vehicle_id: 'v', customer_id: owner.id, role: 'OWNER', valid_from: '2020-01-01', valid_to: null,
          source: 'MANUAL', notes: null, is_active: true,
          customer: { id: owner.id, type: 'PRIVATE', company_name: null, first_name: 'Andrea', last_name: 'Steiner' },
          createdAt: '2020-01-01T08:00:00.000Z', updatedAt: '2020-01-01T08:00:00.000Z',
        }],
      })

      await expect(page.getByRole('heading', { name: copy.parties.title })).toHaveCount(0)
      await expect(page.getByText(copy.parties.title, { exact: true })).toHaveCount(0)
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`aut-2488-vehicle-readonly-no-parties-card-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN the vehicle has an ended party THEN the history toggle shows the count and opens it (${language} ${width})`, async ({ page }, testInfo) => {
      const former = createMockCustomer({ id: 'cust-old', first_name: 'Paula', last_name: 'Vorher' })
      await openVehicle(page, language, width, {
        parties: [{
          id: 'party-old', vehicle_id: 'v', customer_id: former.id, role: 'OWNER', valid_from: '2020-01-01', valid_to: '2023-01-01',
          source: 'MANUAL', notes: null, is_active: false,
          customer: { id: former.id, type: 'PRIVATE', company_name: null, first_name: 'Paula', last_name: 'Vorher' },
          createdAt: '2020-01-01T08:00:00.000Z', updatedAt: '2023-01-01T08:00:00.000Z',
        }],
      })

      const toggle = page.getByRole('button', { name: historyLabel(copy, 1), exact: true })
      await toggle.click()
      await expect(page.getByRole('link', { name: 'Paula Vorher' })).toBeVisible()
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`aut-2488-vehicle-history-open-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }
})
