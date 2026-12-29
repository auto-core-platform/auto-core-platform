import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { createMockBay, createMockCustomer, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-2639: Kunde-, Fahrzeug- und Auftragsdialoge: Pflichtmarkierung, Labels, neutrale Platzhalter, deutsches Datum. */
const oi = deWorkshop.orderIntake
const WIDTHS = [375, 1280] as const

/** The visual required marker is a CSS `::after` star on the label. */
async function hasRequiredMarker(label: import('@playwright/test').Locator) {
  return label.evaluate((node) => getComputedStyle(node, '::after').content.includes('*'))
}

async function mockBase(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
}

for (const width of WIDTHS) {
  test.describe(`AUT-2639 Dialoge (${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 900 } })

    test('Szenario 1: Neuer Kunde markiert Vor- und Nachname, der E-Mail-Satz steht nur hinter dem Info-Icon', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockBase(page)
      await mockCursorList(page, { path: '/api/customers', rows: [] })
      await mockJson(page, '/api/labor/price-groups', { data: [] })
      await mockJson(page, '/api/parts-price-groups', [])
      const corePage = new AutoCorePage(page, deCustomers.list.addCustomer)
      await corePage.navigate('/customers')
      await corePage.createButton.click()
      const dialog = page.getByRole('dialog', { name: deCustomers.dialog.addTitle })
      const first = dialog.getByLabel(deCustomers.dialog.firstName, { exact: true })
      const last = dialog.getByLabel(deCustomers.dialog.lastName, { exact: true })
      await expect(first).toHaveAttribute('aria-required', 'true')
      await expect(last).toHaveAttribute('aria-required', 'true')
      expect(await hasRequiredMarker(dialog.locator('label', { hasText: deCustomers.dialog.firstName }).first())).toBe(true)
      expect(await hasRequiredMarker(dialog.locator('label', { hasText: deCustomers.dialog.lastName }).first())).toBe(true)
      await expect(first).toBeFocused()
      await expect(dialog.getByText(deCustomers.dialog.contactEmailOkDescriptionEstimate)).toHaveCount(0)
      await testInfo.attach(`aut2639-customer-dialog-required-no-sentence-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Anti-Kriterium: the removed sentence took no marker, checkbox or action with it.
      await expect(dialog.getByRole('checkbox', { name: deCustomers.dialog.contactEmailOkLabel })).toBeVisible()
      await expect(dialog.getByRole('button', { name: deCustomers.dialog.createCustomer })).toBeVisible()
      await expect(dialog.getByText(deCustomers.dialog.requiredHint)).toBeVisible()

      await dialog.getByRole('button', { name: deCustomers.dialog.contactEmailOkInfoAria }).click()
      await expect(page.getByRole('dialog').getByText(deCustomers.dialog.contactEmailOkDescriptionEstimate).first()).toBeVisible()
      // The hint's touch area stays inside the row: opening it must not scroll the dialog sideways.
      const sideways = await dialog.evaluate((node) => {
        const scrolled = [node, ...node.querySelectorAll<HTMLElement>('*')].filter((el) => el.scrollLeft !== 0)
        return { scrolled: scrolled.length, overflow: node.scrollWidth - node.clientWidth }
      })
      expect(sideways.scrolled, 'elements scrolled sideways').toBe(0)
      expect(sideways.overflow, 'dialog content wider than the dialog').toBeLessThanOrEqual(0)
      await testInfo.attach(`aut2639-customer-dialog-info-hint-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console, page and network errors').toEqual([])
    })

    test('Szenario 2: Neues Fahrzeug zeigt keine Beispielwerte, nur Marke und Modell tragen das Sternchen', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockBase(page)
      await mockCursorList(page, { path: '/api/vehicles', rows: [] })
      await new AutoCorePage(page, '').navigate('/vehicles')
      await page.getByRole('button', { name: deVehicles.list.addVehicle, exact: true }).click()
      const dialog = page.getByRole('dialog')
      const make = dialog.getByRole('textbox', { name: deVehicles.dialog.make })
      const model = dialog.getByRole('textbox', { name: deVehicles.dialog.model })
      const year = dialog.getByRole('spinbutton', { name: deVehicles.dialog.year })
      await expect(make).not.toHaveAttribute('placeholder', /.+/)
      await expect(model).not.toHaveAttribute('placeholder', /.+/)
      for (const [field, name] of [[make, deVehicles.dialog.make], [model, deVehicles.dialog.model]] as const) {
        await expect(field).toHaveAttribute('aria-required', 'true')
        expect(await hasRequiredMarker(dialog.locator('label', { hasText: name }).first())).toBe(true)
      }
      // AUT-2836: the build year is unknown on the phone, so it carries no marker.
      await expect(year).not.toHaveAttribute('aria-required', 'true')
      expect(await hasRequiredMarker(dialog.locator('label', { hasText: deVehicles.dialog.year }).first())).toBe(false)
      await expect(dialog.getByText(deVehicles.dialog.requiredNote)).toBeVisible()
      await dialog.getByRole('button', { name: deVehicles.dialog.create }).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut2639-vehicle-dialog-no-examples-required-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console, page and network errors').toEqual([])
    })
  })
}

const VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-QA15A',
  customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', block_level: 'NONE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}

async function openOrderDialog(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE], customers: [] } })
  await mockJson(page, '/api/vehicles/veh-1', VEHICLE)
  await mockJson(page, '/api/customers/cus-1', { id: 'cus-1', phone: null })
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await mockEmptyLastOdometer(page)
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
  return page.getByRole('dialog', { name: oi.title })
}

for (const width of WIDTHS) {
  test.describe(`AUT-2639 Werkstattauftrag anlegen (${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 900 } })

    test('Szenario 3: ohne Untertitel, Labels an Suche und Problemfeld, Platzhalter der Suche nicht abgeschnitten', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const dialog = await openOrderDialog(page)
      await dialog.getByRole('tab', { name: oi.tabExisting }).click()
      await expect(dialog.getByText('Bestehendes Fahrzeug suchen oder neues Fahrzeug registrieren')).toHaveCount(0)
      const search = dialog.getByLabel(oi.searchLabel, { exact: true })
      await expect(search).toBeVisible()
      await expect(search).toHaveAttribute('placeholder', oi.searchPlaceholder)
      const clipped = await search.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input)
        const context = document.createElement('canvas').getContext('2d')!
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const space = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        return context.measureText(input.placeholder).width > space
      })
      expect(clipped, 'placeholder is wider than the field').toBe(false)
      const notes = dialog.getByLabel(oi.notesLabel, { exact: true })
      await notes.scrollIntoViewIfNeeded()
      await expect(notes).toBeVisible()
      await testInfo.attach(`aut2639-order-dialog-problem-label-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await search.scrollIntoViewIfNeeded()
      await expect(dialog.getByLabel(oi.odometerPlaceholder)).not.toHaveAttribute('placeholder', /.+/)
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).not.toHaveAttribute('placeholder', /.+/)
      // Anti-Kriterium: Pflichtmarkierungen bleiben.
      await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveAttribute('aria-required', 'true')
      await expect(dialog.getByLabel(oi.odometerPlaceholder)).toHaveAttribute('aria-required', 'true')
      await testInfo.attach(`aut2639-order-dialog-labels-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      if (width === 375) await expectNoPageScroll(page)
      expect(problems, 'console, page and network errors').toEqual([])
    })

    test('Szenario 4: Abholung zugesagt zeigt leer das deutsche Datumsformat', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const dialog = await openOrderDialog(page)
      await dialog.getByRole('tab', { name: oi.tabExisting }).click()
      await dialog.getByLabel(oi.searchLabel, { exact: true }).fill('Skoda')
      await dialog.getByRole('button', { name: /Octavia/ }).click()
      const pickup = dialog.getByLabel(deWorkshop.startService.pickup.label, { exact: true })
      await pickup.scrollIntoViewIfNeeded()
      await expect(pickup).toHaveValue('')
      await expect(pickup).toHaveAttribute('placeholder', deCommon.dateField.placeholder)
      await expect(dialog.getByLabel(deWorkshop.startService.pickup.timeLabel)).toHaveAttribute('placeholder', deCommon.timeField.placeholder)
      await testInfo.attach(`aut2639-order-dialog-pickup-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: deWorkshop.startService.pickup.tomorrow }).click()
      await expect(pickup).toHaveValue(/^\d{2}\.\d{2}\.\d{4}$/)
      await expect(dialog.getByLabel(deWorkshop.startService.pickup.timeLabel)).toHaveValue('17:00')
      await testInfo.attach(`aut2639-order-dialog-pickup-german-date-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console, page and network errors').toEqual([])
    })
  })
}

const ORDER_ID = 'wo-2639'

async function openOrder(page: Page, tasks: unknown[]) {
  const order = {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0089',
      status: 'INTAKE',
      customer: createMockCustomer({ first_name: 'Anna', last_name: 'Muster' }),
      vehicle: createMockVehicle({ plate: 'W-QA15A' }),
    }),
    tasks,
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/measurements`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('AUT-2639 Auftragsdetail bei 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Szenario 5: Auftrag ohne Aufgaben zeigt „Noch keine Aufgaben.“', async ({ page }, testInfo) => {
    await openOrder(page, [])
    const empty = page.getByText(deWorkshop.taskList.noTasks, { exact: true })
    await empty.scrollIntoViewIfNeeded()
    await expect(empty).toBeVisible()
    await testInfo.attach('aut2639-order-no-tasks-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Szenario 6 und Anti-Kriterium: das Kennzeichen steht ungebrochen und ungekürzt in einer Zeile', async ({ page }, testInfo) => {
    await openOrder(page, [])
    const plate = page.getByTestId('order-header-plate')
    await expect(plate).toHaveText('W-QA15A')
    await expect(async () => {
      const box = (await plate.boundingBox())!
      // Without its border: the plate stands in a frame.
      const textHeight = await plate.evaluate((node) => node.clientHeight)
      const lineHeight = await plate.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight))
      expect(textHeight, 'plate is on one line').toBeGreaterThan(0)
      expect(textHeight, 'plate is on one line').toBeLessThanOrEqual(lineHeight + 1)
      expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(375)
    }).toPass({ timeout: 5_000 })
    expect(await plate.evaluate((node) => node.scrollWidth <= node.clientWidth + 1 && getComputedStyle(node).textOverflow !== 'ellipsis')).toBe(true)
    await expectNoPageScroll(page)
    await plate.scrollIntoViewIfNeeded()
    await testInfo.attach('aut2639-order-header-plate-one-line-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
