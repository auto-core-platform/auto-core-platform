import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON } from './helpers/de-common'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { expectListPeekForRecord } from './helpers/peek-list'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import { trackErrors } from './utils/track-errors'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'

/** AUT-1742: a created vehicle turns into a real, clickable row without a manual "Liste aktualisieren". */
type Vehicle = ReturnType<typeof createMockVehicleListItem>

async function fillAndSubmit(page: Page) {
  await new AutoCorePage(page, '').navigate('/vehicles')
  await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('Skoda')
  await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Octavia')
  await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2020')
  await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()
}

test.describe('Vehicle create shows the confirmed row (AUT-1742)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a vehicle is created THEN the confirmed row is listed and opens', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const rows: Vehicle[] = []
    const created = createMockVehicleListItem({ id: 'veh-new', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1742' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockCursorList(page, { path: '/api/vehicles', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      rows.unshift(created)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-new'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) }),
    )

    await fillAndSubmit(page)

    const row = page.locator('[data-table-row="true"]', { hasText: 'Skoda Octavia' })
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-disabled', 'true', { timeout: 1000 })
    await testInfo.attach('aut1742-vehicle-created-real-row-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await row.click()
    await expectListPeekForRecord(page, 'veh-new', /Skoda Octavia/)
    await testInfo.attach('aut1742-vehicle-created-opened-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  const PINNED_CASES = [
    {
      title: 'WHEN the created vehicle is not in the reloaded list THEN the real row stays on top and opens (AUT-2289, de, 375)',
      url: '/vehicles',
      id: 'veh-zzz',
      make: 'Zastava',
      model: 'Yugo',
      plate: 'W-2289',
      sort: null,
      ticket: '2289',
    },
    {
      title: 'WHEN the list is sorted by plate and the new plate sorts last THEN the real row is on top, clickable, and the toast offers Öffnen (AUT-2358, de, 375)',
      url: '/vehicles?sortField=plate&sortDirection=asc',
      id: 'veh-zz',
      make: 'Zastava',
      model: 'Test',
      plate: 'ZZ-999UIA',
      sort: { sortField: 'plate', sortDirection: 'asc' },
      ticket: '2358',
    },
  ]

  for (const c of PINNED_CASES) {
    test(c.title, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      // The list never returns the new vehicle (it sorts beyond the loaded block); only the detail does.
      const rows: Vehicle[] = [createMockVehicleListItem({ id: 'veh-old', make: 'Audi', model: 'A4', plate: 'W-1' })]
      const created = createMockVehicleListItem({ id: c.id, make: c.make, model: c.model, year: 2020, plate: c.plate })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      const requests = await mockCursorList(page, { path: '/api/vehicles', rows })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${c.id}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) }),
      )

      await new AutoCorePage(page, '').navigate(c.url)
      await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill(c.make)
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill(c.model)
      await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2020')
      await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.plate }).fill(c.plate)
      await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

      const row = page.locator('[data-table-row="true"]', { hasText: `${c.make} ${c.model}` })
      await expect(row).toBeVisible({ timeout: 1000 })
      await expect(row).not.toHaveAttribute('aria-disabled', 'true')
      await expect(page.locator('[data-table-row="true"]').first()).toContainText(`${c.make} ${c.model}`)
      const toast = page.locator('[data-sonner-toast]', { hasText: DE_VEHICLES.dialog.created })
      await expect(toast.getByRole('button', { name: DE_COMMON.actions.open })).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      if (c.sort) {
        // The list really asked for the plate sort (the mock does not sort itself).
        expect(requests.list.some((url) => url.searchParams.get('sortField') === c.sort.sortField && url.searchParams.get('sortDirection') === c.sort.sortDirection)).toBe(true)
      }
      await testInfo.attach(`aut-${c.ticket}-vehicle-pinned-row-de-375`, { body: await page.screenshot(), contentType: 'image/png' })

      await row.click()
      await expectListPeekForRecord(page, c.id, new RegExp(`${c.make} ${c.model}`))
      expect(errors).toEqual([])
    })
  }

  /** AUT-1751: the toast after "Fahrzeug anlegen" offers the next step on the new record. */
  async function mockCreateFlow(
    page: Page,
    created: ReturnType<typeof createMockVehicleListItem>,
    customer = createMockCustomer({ id: 'cust-1751', first_name: 'Max', last_name: 'Mustermann' }),
  ) {
    const rows: Vehicle[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockCursorList(page, { path: '/api/vehicles', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: { data: [customer], meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      rows.unshift(created)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
    })
    const detail = { ...created, sales_orders: [], workshop_orders: [], invoices: [] }
    await mockEmptyPayerProposal(page)
    for (const [path, body] of [
      [`/api/vehicles/${created.id}`, detail],
      [`/api/vehicles/${created.id}/parties`, { data: [], suggested_bill_to: null }],
      [`/api/vehicles/${created.id}/inspection-records`, []],
      [`/api/vehicles/${created.id}/pickerl-open-order`, null],
      [`/api/vehicles/${created.id}/notices`, { data: [] }],
      ['/api/workshop/orders', { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } }],
      // "Service starten" puts the vehicle's plate into the intake search field, which searches it.
      ['/api/workshop/search', { data: { vehicles: [], customers: [] }, meta: { total: 0, page: 1, limit: 0, totalPages: 0 } }],
      [`/api/vehicles/${created.id}/notices?status=OPEN`, { data: [] }],
      ['/api/inspection-source-connections', { data: [] }],
      ['/api/workshop/orders/last-odometer', { odometer: null, recordedAt: null, orderNumber: null, source: null }],
      ['/api/workshop/orders/vehicle-open', { orders: [] }],
      [`/api/tyre-sets/by-vehicle/${created.id}`, []],
      [`/api/tyre-sets/by-customer/${customer.id}`, []],
      [`/api/customers/${customer.id}`, customer],
    ] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback(),
      )
    }
  }

  test('WHEN a vehicle with a customer is created THEN the toast opens it and starts the service order in one click', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const customer = createMockCustomer({ id: 'cust-1751', first_name: 'Max', last_name: 'Mustermann' })
    const created = createMockVehicleListItem({ id: 'veh-1751', make: 'Skoda', model: 'Octavia', customer })
    await mockCreateFlow(page, created, customer)

    await new AutoCorePage(page, '').navigate('/vehicles')
    await page.getByRole('button', { name: DE_VEHICLES.list.addVehicle, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.make }).fill('Skoda')
    await dialog.getByRole('textbox', { name: DE_VEHICLES.dialog.model }).fill('Octavia')
    await dialog.getByRole('spinbutton', { name: DE_VEHICLES.dialog.year }).fill('2020')
    await dialog.getByRole('combobox').filter({ hasText: deCustomers.search.selectPlaceholder }).click()
    await page.getByRole('option', { name: /Max Mustermann/ }).click()
    await dialog.getByRole('button', { name: DE_VEHICLES.dialog.create }).click()

    const toast = page.locator('[data-sonner-toast]', { hasText: DE_VEHICLES.dialog.created })
    await expect(toast.getByRole('button', { name: DE_COMMON.actions.open })).toBeVisible()
    await expect(toast.getByRole('button', { name: DE_VEHICLES.detail.serviceOrder })).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    for (const name of [DE_COMMON.actions.open, DE_VEHICLES.detail.serviceOrder]) {
      const box = await toast.getByRole('button', { name }).boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('aut1751-vehicle-created-toast-with-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await toast.getByRole('button', { name: DE_VEHICLES.detail.serviceOrder }).click()
    await expect(page).toHaveURL(/\/vehicles\/veh-1751/)
    await expect(page.getByRole('dialog').getByRole('heading', { name: deWorkshop.orderIntake.title })).toBeVisible()
    await testInfo.attach('aut1751-vehicle-created-service-order-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN a vehicle without a customer is created THEN the toast only offers Öffnen and opens the vehicle', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const created = createMockVehicleListItem({ id: 'veh-1751', make: 'Skoda', model: 'Octavia' })
    await mockCreateFlow(page, { ...created, customer: null } as typeof created)

    await fillAndSubmit(page)

    const toast = page.locator('[data-sonner-toast]', { hasText: DE_VEHICLES.dialog.created })
    await expect(toast.getByRole('button', { name: DE_COMMON.actions.open })).toBeVisible()
    await expect(toast.getByRole('button', { name: DE_VEHICLES.detail.serviceOrder })).toHaveCount(0)
    await expect(toast).toHaveCSS('opacity', '1')
    await testInfo.attach('aut1751-vehicle-created-toast-no-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await toast.getByRole('button', { name: DE_COMMON.actions.open }).click()
    await expect(page).toHaveURL(/\/vehicles\/veh-1751$/)
    expect(errors).toEqual([])
  })
})
