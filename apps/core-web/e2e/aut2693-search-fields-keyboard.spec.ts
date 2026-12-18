import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson } from './helpers/quick-register'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockPlannerApi } from './utils/planner-mocks'
import { createMockBay, createMockCustomer, createMockListResponse } from './utils/mock-factories'
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2693: search fields with a hit list: German label, visible focus, Enter takes the first/only hit, ArrowDown enters the list. */
const oi = deWorkshop.orderIntake
const FILTERS = deWorkshop.estimateList.filters
const WIDTHS = [375, 1280] as const

const CUSTOMER = createMockCustomer({ id: 'cus-2693', first_name: 'Anna', last_name: 'Muster' })
const VEHICLE = {
  id: 'veh-2693', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-QA2693',
  customer: { id: 'cus-2693', first_name: 'Anna', last_name: 'Muster', block_level: 'NONE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function mockShell(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
}

for (const width of WIDTHS) {
  test.describe(`AUT-2693 Suchfelder per Tastatur (${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 900 } })

    test('Szenarien 1 und 2: KVA-Kundensuche hat deutsches Label und Fokusrahmen, Enter übernimmt den ersten Treffer', async ({ page }, testInfo) => {
      await mockShell(page)
      await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
      await mockCursorList(page, { path: '/api/customers', rows: [CUSTOMER, createMockCustomer({ id: 'cus-other', first_name: 'Bernd', last_name: 'Zweiter' })] })
      await new AutoCorePage(page, 'Kostenvoranschläge').navigate('/workshop/estimates')
      await page.getByRole('button', { name: 'Neuer Kostenvoranschlag' }).click()
      await page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' }).getByRole('combobox', { name: FILTERS.customer }).click()
      const input = page.getByRole('combobox', { name: deCommon.commandInput.label })
      await expect(input).toBeFocused()
      await expect(page.getByRole('combobox', { name: 'Search' })).toHaveCount(0)
      await expect(page.getByRole('option').first()).toBeVisible()
      await expect(input.locator('xpath=..')).toHaveCSS('box-shadow', /rgb/)
      await shot(page, testInfo, `search-field-label-focus-de-${width}`)

      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' }).getByRole('combobox', { name: FILTERS.customer })).toContainText('Anna Muster')
      await shot(page, testInfo, `estimate-customer-enter-first-hit-de-${width}`)
    })

    test('Szenario 2: getippter Begriff, Enter vor der Antwort übernimmt nichts, danach den ersten Treffer zum Begriff', async ({ page }, testInfo) => {
      await mockShell(page)
      await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
      const other = createMockCustomer({ id: 'cus-other', first_name: 'Bernd', last_name: 'Zweiter' })
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => { release = resolve })
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        const term = new URL(route.request().url()).searchParams.get('search')
        if (term) await gate
        return route.fulfill({ json: createMockListResponse(term ? [other] : [CUSTOMER]) })
      })
      await new AutoCorePage(page, 'Kostenvoranschläge').navigate('/workshop/estimates')
      await page.getByRole('button', { name: 'Neuer Kostenvoranschlag' }).click()
      const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
      const trigger = dialog.getByRole('combobox', { name: FILTERS.customer })
      await trigger.click()
      await expect(page.getByRole('option', { name: /Anna Muster/ })).toBeVisible()
      await page.keyboard.type('Zweiter')
      await page.waitForTimeout(500)
      await page.keyboard.press('Enter')
      await expect(trigger).toContainText(deWorkshop.estimateQuote.customerPick)
      await shot(page, testInfo, `estimate-customer-enter-pending-de-${width}`)

      release()
      await expect(page.getByRole('option', { name: /Bernd Zweiter/ })).toBeVisible()
      await page.keyboard.press('Enter')
      await expect(trigger).toContainText('Bernd Zweiter')
      await shot(page, testInfo, `estimate-customer-enter-typed-term-de-${width}`)
    })

    test('Anti: Enter bei leerer Trefferliste übernimmt nichts', async ({ page }, testInfo) => {
      await mockShell(page)
      await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
      await mockCursorList(page, { path: '/api/customers', rows: [] })
      await new AutoCorePage(page, 'Kostenvoranschläge').navigate('/workshop/estimates')
      await page.getByRole('button', { name: 'Neuer Kostenvoranschlag' }).click()
      await page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' }).getByRole('combobox', { name: FILTERS.customer }).click()
      await expect(page.getByText(FILTERS.customerEmpty)).toBeVisible()
      await page.keyboard.press('Enter')
      await expect(page.getByText(FILTERS.customerEmpty)).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' }).getByRole('combobox', { name: FILTERS.customer })).toContainText(deWorkshop.estimateQuote.customerPick)
      await shot(page, testInfo, `search-enter-empty-list-de-${width}`)
    })

    test('Szenario 3: Auftrag-Dialog übernimmt den Einzeltreffer mit Enter', async ({ page }, testInfo) => {
      await mockShell(page)
      await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
      await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
      await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
      await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE], customers: [] } })
      await mockJson(page, '/api/vehicles/veh-2693', VEHICLE)
      await mockJson(page, '/api/customers/cus-2693', { id: 'cus-2693', phone: null })
      await mockJson(page, '/api/vehicles/veh-2693/notices', { data: [], open_count: 0 })
      await mockEmptyLastOdometer(page)
      await new AutoCorePage(page, '').navigate('/workshop/intake')
      await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
      const dialog = page.getByRole('dialog', { name: oi.title })
      await dialog.getByRole('tab', { name: oi.tabExisting }).click()
      const search = dialog.getByLabel(oi.searchLabel, { exact: true })
      await search.fill('W-QA2693')
      await expect(dialog.getByRole('button', { name: /W-QA2693/ })).toBeVisible()
      await search.press('Enter')
      await expect(dialog.getByText(oi.selectedVehicle)).toBeVisible()
      await expect(dialog.getByRole('button', { name: /W-QA2693/ })).toHaveClass(/(^|\s)bg-accent(\s|$)/)
      await shot(page, testInfo, `intake-single-hit-enter-de-${width}`)
    })

    test('Szenario 4: Planer-Suche, Pfeil runter geht in die Trefferliste', async ({ page }, testInfo) => {
      const bay = createMockBay({ id: 'bay-2693', name: 'Bay 01', isActive: true, sortOrder: 1 })
      await mockShell(page)
      await mockPlannerApi(page, {
        planner: {
          timezone: 'Europe/Vienna', slotMinutes: 60,
          range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
          openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
          holidays: [], bays: [bay], employeesAway: [], bookings: [],
        },
        bays: [bay], mechanics: [], viewMode: 'week',
      })
      const second = { ...VEHICLE, id: 'veh-2693b', plate: 'W-QA2693B' }
      await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE, second], customers: [] } })
      await new AutoCorePage(page, 'Werkstattplaner').navigate('/workshop/planner?date=2026-12-07')
      await page.getByRole('button', { name: '+ Werkstattauftrag' }).click()
      const sheet = page.getByRole('dialog', { name: 'Werkstattauftrag planen' })
      const search = sheet.getByLabel('Fahrzeug oder Kunde suchen')
      await search.fill('W-QA2693')
      const hits = sheet.getByRole('button', { name: /W-QA2693/ })
      await expect(hits).toHaveCount(2)
      await search.press('ArrowDown')
      await expect(hits.first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(hits.nth(1)).toBeFocused()
      await shot(page, testInfo, `planner-search-arrowdown-list-de-${width}`)
    })
    test('Szenario 1 (EN): Suchfeld heißt englisch "Search" aus der Übersetzung und zeigt den Fokusrahmen', async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      await mockShell(page)
      await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
      await mockCursorList(page, { path: '/api/customers', rows: [CUSTOMER] })
      await new AutoCorePage(page, 'Estimates').navigate('/workshop/estimates')
      const dialogName = enWorkshop.estimateQuote.title
      await page.getByRole('button', { name: dialogName }).click()
      await page.getByRole('dialog', { name: dialogName }).getByRole('combobox', { name: enWorkshop.estimateList.filters.customer }).click()
      const input = page.getByRole('combobox', { name: enCommon.commandInput.label })
      await expect(input).toBeFocused()
      await expect(input.locator('xpath=..')).toHaveCSS('box-shadow', /rgb/)
      await shot(page, testInfo, `search-field-label-focus-en-${width}`)
    })
  })
}
