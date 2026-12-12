import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }

// AUT-1761: detail headers show business identifiers, never a database id fragment.
const VIN = 'WAUZZZ8V1KA123456'
const PLATE = 'W-7741UA'
const PHONE = '+43 660 1234567'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const LOCALES = [
  { language: 'de', vehicles: deVehicles, customers: deCustomers },
  { language: 'en', vehicles: enVehicles, customers: enCustomers },
] as const

async function prepare(page: Page, language: string, width: number) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
}

async function openVehicle(page: Page, vin: string | null) {
  const owner = createMockCustomer({ id: 'cust-aut1761', first_name: 'Elisabeth', last_name: 'Wagner' })
  const vehicle = {
    ...createMockVehicleListItem({ make: 'Audi', model: 'A3', year: 2020, plate: PLATE, vin }),
    first_registration_date: null,
    sales_orders: [], workshop_orders: [], invoices: [],
    customer: owner,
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
    [`/api/tyre-sets/by-customer/${owner.id}`, []],
    [`/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null }],
  ]
  for (const [path, body] of quiet) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(vehicle)))
  await page.goto(`/vehicles/${vehicle.id}`)
  return vehicle
}

async function openCustomer(page: Page, phone: string | null) {
  const id = 'cust-aut1761-detail'
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${id}/activity`)), (route) =>
    route.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${id}`), (route) =>
    route.fulfill(json(createMockCustomerDetailResponse({ id, first_name: 'Elisabeth', last_name: 'Wagner', phone }))),
  )
  await page.goto(`/customers/${id}`)
  return id
}

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)

test.describe('Detail headers show business identifiers (AUT-1761)', () => {
  for (const { language, vehicles } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN a vehicle is opened THEN the header shows plate and VIN, no id fragment (${language} ${width})`, async ({ page }, testInfo) => {
      await prepare(page, language, width)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const vehicle = await openVehicle(page, VIN)

      const header = page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::div[1]')
      await expect(header).toContainText(PLATE)
      await expect(header).toContainText(vehicles.detail.vinLabel.replace('{{vin}}', VIN))
      await expect(header).not.toContainText(vehicle.id.slice(0, 8))
      await expect(header).not.toContainText('ID:')
      await expect(page.getByRole('button', { name: vehicles.detail.copyVinAria })).toBeVisible()
      expect(await noHorizontalScroll(page)).toBe(true)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1761-vehicle-header-plate-vin-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the copy button is tapped on a phone THEN it is a 44px target and confirms (de 375)', async ({ page, context }, testInfo) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await prepare(page, 'de', 375)
    await openVehicle(page, VIN)

    const copy = page.getByRole('button', { name: deVehicles.detail.copyVinAria })
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await copy.click()
    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: deVehicles.detail.vinCopied })
    await expect(toast).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(VIN)
    // Let the enter animation finish so the toast text is fully opaque and readable.
    await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    await testInfo.attach('aut-1761-vehicle-vin-copied-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  test('WHEN the vehicle has no VIN THEN plate stays and no copy button or id shows (de 375)', async ({ page }, testInfo) => {
    await prepare(page, 'de', 375)
    await openVehicle(page, null)

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText(PLATE).first()).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.detail.copyVinAria })).toHaveCount(0)
    await expect(page.getByText(/^ID: /)).toHaveCount(0)
    await testInfo.attach('aut-1761-vehicle-header-no-vin-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const { language, customers } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN a customer is opened THEN the header shows the phone, no id fragment (${language} ${width})`, async ({ page }, testInfo) => {
      await prepare(page, language, width)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const id = await openCustomer(page, PHONE)

      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Elisabeth Wagner')
      await expect(page.getByText(customers.detail.phoneLabel.replace('{{phone}}', PHONE))).toBeVisible()
      await expect(page.getByText(id.slice(0, 8))).toHaveCount(0)
      await expect(page.getByText(/^ID: /)).toHaveCount(0)
      expect(await noHorizontalScroll(page)).toBe(true)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-1761-customer-header-phone-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the customer has no phone THEN the header shows no id fallback (de 375)', async ({ page }, testInfo) => {
    await prepare(page, 'de', 375)
    const id = await openCustomer(page, null)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Elisabeth Wagner')
    await expect(page.getByText(deCustomers.detail.phoneLabel.replace(': {{phone}}', ''))).toHaveCount(0)
    await expect(page.getByText(id.slice(0, 8))).toHaveCount(0)
    await testInfo.attach('aut-1761-customer-header-no-phone-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
