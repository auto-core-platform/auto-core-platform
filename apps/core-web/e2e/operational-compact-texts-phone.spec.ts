import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { captureDocScreenshot } from './utils/doc-screenshot'
import { mockCursorList } from './utils/cursor-list-mock'
import { DE_COMMON } from './helpers/de-common'
import { DE_AGENT } from './helpers/de-agent'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import enVehicleStock from '../../../locales/en/vehicleStock.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import enNav from '../../../locales/en/nav.json' with { type: 'json' }
import deReports from '../../../locales/de/reports.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/** AUT-1165 deleted the team section's own heading and helper sentence, so the sentence is asserted by literal copy. */
const removedTeamDescription: Record<'de' | 'en', string> = {
  de: 'Mandantenbenutzer einladen und ihre Mitgliedsrollen verwalten.',
  en: 'Invite tenant users and manage their membership roles.',
}

test.describe('AUT-844: Operational compact texts on phone (375px)', () => {
  test.use({ viewport: { width: 375, height: 667 } })

  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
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
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json([])),
    )
  })

  test('invoice detail shows short fiscal off note and omits duplicate card', async ({ page }, testInfo) => {
    const invoiceId = 'inv-compact-1'
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
      route.fulfill(
        json({
          id: invoiceId,
          status: 'ISSUED',
          invoice_number: 'RE-2026-0001',
          date: '2026-09-21T00:00:00.000Z',
          due_date: '2026-10-05T00:00:00.000Z',
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
          tax_mode: 'STANDARD',
          workshop_order_id: 'wo-compact-1',
          customer: {
            id: 'cust-1',
            type: 'PRIVATE',
            first_name: 'Max',
            last_name: 'Mustermann',
            company_name: null,
            email: 'max@example.com',
            phone: null,
          },
          items: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/settlement`), (route) =>
      route.fulfill(
        json({
          invoiceId,
          invoiceStatus: 'ISSUED',
          rksvMode: 'OFF',
          payment: null,
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/credit-notes`), (route) =>
      route.fulfill(
        json({
          originalInvoiceId: invoiceId,
          coverageStatus: 'NONE',
          creditedGross: '0.00',
          remainingGross: '120.00',
          creditNotes: [],
        }),
      ),
    )

    await page.goto(`/sales/invoices/${invoiceId}`)
    await page.waitForLoadState('networkidle')

    // Short line present in actions area
    await expect(page.getByText(DE_FINANCE.settlement.fiscalOff)).toBeVisible()
    // No duplicate Abrechnung card without action
    await expect(page.getByText('Der fiskalische Abrechnungsweg ist für diesen Rechtsträger ausgeschaltet')).toHaveCount(0)

    await page.screenshot({
      path: testInfo.outputPath('aut-844-invoice-detail-375.png'),
      fullPage: true,
    })
  })

  test('accounting export readiness shows compact inactive profile with header settings action', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
      route.fulfill(
        json([
          { id: 'le-1', name: 'Autohaus GmbH', is_active: true },
        ]),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) =>
      route.fulfill(
        json({
          legalEntityId: 'le-1',
          legalEntity: { id: 'le-1', name: 'Autohaus GmbH' },
          dateFrom: '2026-09-01',
          dateTo: '2026-09-30',
          periodClosed: false,
          exportProfile: {
            configured: true,
            canGenerate: false,
            gaps: [
              { code: 'inactive' },
              { code: 'missingField', field: 'chart' },
              { code: 'missingSourceMappings', count: 3 },
            ],
          },
          summary: {
            documentCount: 0,
            exportableCount: 0,
            blockedCount: 0,
            reasons: [],
          },
          data: [],
          tenantWideBlockers: [],
          meta: { page: 1, limit: 10, total: 0, pageCount: 1 },
        }),
      ),
    )

    await page.goto('/finance/accounting-export-readiness')
    await page.waitForLoadState('networkidle')

    // Short status line; the header settings button is the single settings action and stays 44px
    await expect(page.getByText(DE_FINANCE.accountingExportReadiness.exportProfileDisabled)).toBeVisible()
    await expect(page.getByTestId('export-profile-gaps').getByRole('listitem')).toHaveCount(3)
    const editProfile = page.getByRole('link', { name: DE_FINANCE.accountingExportReadiness.profileGaps.editProfile })
    await expect(editProfile).toHaveAttribute('href', /subtab=accounting-export&legalEntityId=le-1/)
    expect((await editProfile.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const settingsButton = page.getByRole('link', { name: DE_FINANCE.actions.openSettings })
    await expect(settingsButton).toBeVisible()
    expect((await settingsButton.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    // Old long text not present
    await expect(page.getByText(/Für diesen Rechtsträger ist kein Buchhaltungsexport-Profil hinterlegt/)).toHaveCount(0)

    await page.screenshot({
      path: testInfo.outputPath('aut-844-export-readiness-375.png'),
      fullPage: true,
    })
    await testInfo.attach('aut-1295-export-profile-gaps-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('agent supervision omits permanent safety banner on normal state', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/proposals'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/activity'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/decision-shadow-logs'), (route) =>
      route.fulfill(json({ data: [], nextCursor: null })),
    )

    await page.goto('/agent/supervision')
    await page.waitForLoadState('networkidle')

    // Safety banner is not rendered
    await expect(page.getByTestId('agent-safety-banner')).toHaveCount(0)

    // Switch to Entscheidungs-Schatten tab
    await page.getByTestId('tab-decision-shadow').click()

    // Explanatory paragraph is removed, info icon exists
    await expect(page.getByRole('button', { name: DE_AGENT.decisionShadow.infoAria })).toBeVisible()
    await expect(page.getByText('Nur-Lese-Ansicht der im Schattenmodus protokollierten KI-Vorschläge')).toHaveCount(0)

    await page.screenshot({
      path: testInfo.outputPath('aut-844-agent-supervision-375.png'),
      fullPage: true,
    })
  })

  test('dashboard shows compact onboarding and empty widget messages', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [] })))
    // Role defaults are put in on a first visit; this test needs the empty state of a user who removed them.
    await page.addInitScript(() => {
      window.localStorage.setItem('acp:dashboard-widgets:e2e-test-user:defaults', '1')
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0 } })),
    )

    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')

    // Compact onboarding card omits helper description (AUT-1033)
    await expect(page.getByText(DE_COMMON.onboarding.title)).toBeVisible()
    await expect(page.getByText(DE_COMMON.onboarding.description)).toHaveCount(0)
    // Compact empty widgets message (one short line)
    await expect(page.getByText(DE_COMMON.dashboard.emptyWidgets)).toBeVisible()

    await page.screenshot({
      path: testInfo.outputPath('aut-844-dashboard-375.png'),
      fullPage: true,
    })
  })

  test('vehicle detail shows compact info buttons meeting 44px touch target', async ({ page }, testInfo) => {
    const vehicleId = 'veh-compact-1'
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}`), (route) =>
      route.fulfill(
        json({
          id: vehicleId,
          vin: 'WAUZZZ8V1GA000001',
          make: 'Audi',
          model: 'A3',
          year: 2018,
          license_plate: 'W-12345X',
          status: 'ACTIVE',
          pickerl_due: {
            due_date: '2026-10-31',
            due_month: '2026-10',
            status: 'WARNING',
            warnings: [
              { code: 'NO_INSPECTION_RECORDS', message: 'Keine Prüfbefunde vorhanden' },
            ],
          },
          sales: [
            {
              id: 'sale-1',
              vehicle_id: vehicleId,
              status: 'COMPLETED',
              buyer_is_consumer: true,
              contract_date: '2026-01-10',
              handover_date: '2026-01-15',
              gewaehrleistung_ends_on: '2028-01-15',
              presumption_ends_on: '2027-01-15',
              gewaehrleistung_status: 'ACTIVE',
            },
          ],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
          customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}/parties`), (route) =>
      route.fulfill(json({ data: [], suggested_bill_to: null })),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}/inspection-records`), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicleId}/pickerl-open-order`), (route) =>
      route.fulfill(json(null)),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
      route.fulfill(json({ data: [{ id: 'conn-1' }] })),
    )

    await page.goto(`/vehicles/${vehicleId}`)
    await page.waitForLoadState('networkidle')

    // Info buttons exist and meet >= 44px phone touch target
    const pickerlInfo = page.getByRole('button', { name: DE_VEHICLES.pickerlSection.warningsInfoAria })
    await expect(pickerlInfo).toBeVisible()
    const pickerlBox = (await pickerlInfo.boundingBox())!
    expect(pickerlBox.width).toBeGreaterThanOrEqual(44)
    expect(pickerlBox.height).toBeGreaterThanOrEqual(44)

    const gewaehrleistungInfo = page.getByRole('button', { name: DE_VEHICLES.gewaehrleistungSection.repairsNoteAria })
    await expect(gewaehrleistungInfo).toBeVisible()
    const gewaehrleistungBox = (await gewaehrleistungInfo.boundingBox())!
    expect(gewaehrleistungBox.width).toBeGreaterThanOrEqual(44)
    expect(gewaehrleistungBox.height).toBeGreaterThanOrEqual(44)

    await page.screenshot({
      path: testInfo.outputPath('aut-844-vehicle-detail-375.png'),
      fullPage: true,
    })
  })
})

async function ensureUiLanguage(page: Page, language: 'de' | 'en') {
  const current = await page.evaluate((key) => window.localStorage.getItem(key), UI_LANGUAGE_STORAGE_KEY)
  if (current === language) return
  await page.evaluate(
    ({ key, language }) => window.localStorage.setItem(key, language),
    { key: UI_LANGUAGE_STORAGE_KEY, language },
  )
  await page.reload({ waitUntil: 'networkidle' })
}

test.describe('AUT-952: Kompakte Texte — no repeated OK badges or explanatory subtitles', () => {
  // Several full page loads with networkidle in two languages exceed the default 30s on slow runners.
  test.describe.configure({ timeout: 90_000 })
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: 'site-1',
          memberships: [],
          locale: 'de',
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: null,
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill(json([{ id: 'site-1', name: 'Wien', code: 'WIE' }])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: [] })),
    )
  })

  // Scenario 1
  test('WHEN an ADMIN opens /vehicle-stock at 375px in DE with in-stock rows THEN no row shows Auf Lager and year stays visible', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockCursorList(page, {
      path: '/api/vehicle-stock',
      rows: [
        { id: 'vs-1', make: 'Audi', model: 'A4', year: 2021, vin: 'WAUZZZ8K9BA000001', plate: 'W-101AA', color: 'Blau', stock_status: 'IN_STOCK' },
      ],
    })

    await page.goto('/vehicle-stock')
    await page.waitForLoadState('networkidle')

    await expect(page.getByText('Audi A4')).toBeVisible()
    await expect(page.getByText('2021')).toBeVisible()
    await expect(page.getByText(deVehicleStock.reports.stockStatus.IN_STOCK)).toHaveCount(0)
    await captureDocScreenshot(page, 'aut-952-vehicle-stock-de-375.png', { fullPage: true })
  })

  // Scenario 2
  test('WHEN /vehicle-stock is opened in EN THEN no per-row OK-state status text is shown', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockCursorList(page, {
      path: '/api/vehicle-stock',
      rows: [
        { id: 'vs-1', make: 'Audi', model: 'A4', year: 2021, vin: 'WAUZZZ8K9BA000001', plate: 'W-101AA', color: 'Blue', stock_status: 'IN_STOCK' },
      ],
    })

    await page.goto('/vehicle-stock')
    await page.waitForLoadState('networkidle')
    await ensureUiLanguage(page, 'en')

    await expect(page.getByText('Audi A4')).toBeVisible()
    await expect(page.getByText('2021')).toBeVisible()
    await expect(page.getByText(enVehicleStock.reports.stockStatus.IN_STOCK)).toHaveCount(0)
    await captureDocScreenshot(page, 'aut-952-vehicle-stock-en-375.png', { fullPage: true })
  })

  // Scenario 4
  test('WHEN /workshop/board is opened at 390px THEN cards do not carry a repeated Keine Teile chip', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'wo-1',
              orderNumber: 'WO-2026-0101',
              status: 'INTAKE',
              customer: null,
              vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-202BB' },
              mechanicId: null,
              bayId: null,
              stagingLocationId: null,
              partsStatus: 'NO_PARTS',
              tasks: [],
              createdAt: '2026-04-27T00:00:00.000Z',
              updatedAt: '2026-04-27T00:00:00.000Z',
            },
          ],
        }),
      ),
    )

    await page.goto('/workshop/board')
    await page.waitForLoadState('networkidle')

    await expect(page.getByText('WO-2026-0101')).toBeVisible()
    await expect(page.getByText('Keine Teile')).toHaveCount(0)
    await captureDocScreenshot(page, 'aut-952-workshop-board-de-390.png', { fullPage: true })
  })

  // Scenario 5
  test('WHEN KVA, capacity, vehicles, transfers, invoices, export-ready and vehicle-data are opened at 375px in DE and EN THEN no explanatory subtitle is shown', async ({ page }, testInfo) => {
    // 14 page loads (7 pages x DE/EN) take ~33s on a loaded runner; the default 30s limit is too tight.
    test.slow()
    await page.setViewportSize({ width: 375, height: 667 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) =>
      route.fulfill(json({ data: [], meta: { page_size: 25, next_cursor: null } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/capacity'), (route) =>
      route.fulfill(json({ weekStart: '2026-11-16', timezone: 'Europe/Vienna', days: [], bays: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), (route) =>
      route.fulfill(json({
        defaultIdentityAdapterId: null,
        defaultPartsAftermarketAdapterId: null,
        defaultLaborAftermarketAdapterId: null,
        defaultLaborCategoryId: null,
        awMinutes: 6,
        hasIdentityCredential: false,
        hasPartsAftermarketCredential: false,
        hasLaborAftermarketCredential: false,
        oemConcerns: [],
      })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), (route) =>
      route.fulfill(json({ data: [] })),
    )

    const checks: Array<{ slug: string; path: string; titleDe: string; titleEn: string; de: string; en: string }> = [
      { slug: 'estimates', path: '/workshop/estimates', titleDe: deWorkshop.estimateList.title, titleEn: enWorkshop.estimateList.title, de: deWorkshop.estimateList.description, en: enWorkshop.estimateList.description },
      { slug: 'capacity', path: '/workshop/capacity', titleDe: deWorkshop.capacity.page.title, titleEn: enWorkshop.capacity.page.title, de: deWorkshop.capacity.page.description, en: enWorkshop.capacity.page.description },
      { slug: 'vehicles', path: '/vehicles', titleDe: deVehicles.list.title, titleEn: enVehicles.list.title, de: deVehicles.list.description, en: enVehicles.list.description },
      { slug: 'transfers', path: '/stock-transfers', titleDe: deInventory.stockTransfers.list.title, titleEn: enInventory.stockTransfers.list.title, de: deInventory.stockTransfers.list.description, en: enInventory.stockTransfers.list.description },
      { slug: 'invoices', path: '/sales/invoices', titleDe: deSales.invoices.list.title, titleEn: enSales.invoices.list.title, de: deSales.invoices.list.description, en: enSales.invoices.list.description },
      { slug: 'export-ready', path: '/finance/accounting-export-readiness', titleDe: deFinance.accountingExportReadiness.title, titleEn: enFinance.accountingExportReadiness.title, de: deFinance.accountingExportReadiness.subtitle, en: enFinance.accountingExportReadiness.subtitle },
      { slug: 'vehicle-data', path: '/settings/vehicle-data', titleDe: deSettings.vehicleData.catalog.title, titleEn: enSettings.vehicleData.catalog.title, de: deSettings.vehicleData.catalog.awMinutesHint, en: enSettings.vehicleData.catalog.awMinutesHint },
    ]

    for (const language of ['de', 'en'] as const) {
      for (const item of checks) {
        await page.goto(item.path)
        await page.waitForLoadState('networkidle')
        await ensureUiLanguage(page, language)
        await expect(page.getByText(language === 'de' ? item.titleDe : item.titleEn).first()).toBeVisible()
        await expect(page.getByText(language === 'de' ? item.de : item.en)).toHaveCount(0)
        if (item.slug === 'capacity') {
          const overbookedHint = language === 'de' ? deWorkshop.capacity.page.overbookedHint : enWorkshop.capacity.page.overbookedHint
          await expect(page.getByText(overbookedHint)).toHaveCount(0)
          await captureDocScreenshot(page, `aut-952-${item.slug}-${language}-375.png`, { fullPage: true })
          const infoButton = page.getByTestId('capacity-overbooked-info')
          await expect(infoButton).toBeVisible()
          await infoButton.click()
          await expect(page.getByText(overbookedHint)).toBeVisible()
          continue
        }
        await captureDocScreenshot(page, `aut-952-${item.slug}-${language}-375.png`, { fullPage: true })
      }
    }
    await testInfo.attach('compact-texts-last-page-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // Scenario 6
  test('WHEN check-in, customer detail, vehicle detail, estimates and inventory list are opened at 375px in DE and EN THEN helper texts and inventory OK badge are absent', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1'), (route) =>
      route.fulfill(json({ id: 'wo-1', order_number: 'WO-2026-0001', status: 'INTAKE', customer: { id: 'c-1', first_name: 'Max', last_name: 'Muster' }, vehicle: { id: 'v-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-1' }, tasks: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in'), (route) =>
      route.fulfill(json({
        id: 'ci-1',
        workshop_order_id: 'wo-1',
        status: 'DRAFT',
        revision: 1,
        odometer: 10000,
        fuel_level: 50,
        items_left: null,
        key_count: 2,
        warning_lights: [],
        damage_markers_json: [],
        condition_json: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
        customer_signature_media_id: null,
        acknowledgement_version: null,
        completed_at: null,
        created_at: '2026-11-19T00:00:00.000Z',
        updated_at: '2026-11-19T00:00:00.000Z',
      })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in/media'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in/inspection'), (route) =>
      route.fulfill(json(null)),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
      route.fulfill(json({ id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', vehicles: [], sales_orders: [], workshop_orders: [], invoices: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) =>
      route.fulfill(json({ id: 'veh-1', vin: 'WAUZZZ8V1GA000001', make: 'Audi', model: 'A3', year: 2018, license_plate: 'W-12345X', status: 'ACTIVE', pickerl_due: { due_date: '2027-03-31', due_month: '2027-03', status: 'OK', warnings: [] }, sales: [], sales_orders: [], workshop_orders: [], invoices: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/parties'), (route) =>
      route.fulfill(json({ data: [], suggested_bill_to: null })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/inspection-records'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/pickerl-open-order'), (route) =>
      route.fulfill(json(null)),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [{ id: 'part-1', sku: 'BRK-001', name: 'Brake Pad', brand: 'Bosch', price: 49.9, status: 'IN_STOCK', quantity_available: 4, warehouse_location: 'A-1', revision: 0 }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/locations'), (route) =>
      route.fulfill(json([])),
    )

    for (const language of ['de', 'en'] as const) {
      const w = language === 'de' ? deWorkshop : enWorkshop
      const c = language === 'de' ? deCustomers : enCustomers
      const v = language === 'de' ? deVehicles : enVehicles

      await page.goto('/workshop/orders/wo-1/check-in')
      await page.waitForLoadState('networkidle')
      await ensureUiLanguage(page, language)
      await expect(page.getByText(w.checkIn.offline.storageEvictionHint)).toHaveCount(0)
      const infoButton = page.getByTestId('check-in-storage-eviction-info')
      await expect(infoButton).toBeVisible()
      await infoButton.click()
      await expect(page.getByText(w.checkIn.offline.storageEvictionHint)).toBeVisible()

      await page.goto('/customers/cust-1')
      await page.waitForLoadState('networkidle')
      await expect(page.getByText(c.detail.invoiceHint)).toHaveCount(0)

      await page.goto('/vehicles/veh-1')
      await page.waitForLoadState('networkidle')
      await expect(page.getByText(v.pickerlSection.subtitle)).toHaveCount(0)

      await page.goto('/inventory')
      await page.waitForLoadState('networkidle')
      await expect(page.getByText('BRK-001')).toBeVisible()
      await expect(page.getByText(language === 'de' ? 'Auf Lager' : 'In Stock')).toHaveCount(0)
    }
  })
})

test.describe('AUT-1033: Remaining page subtitles and helper sentences', () => {
  // Several full page loads with networkidle in two languages exceed the default 30s on slow runners.
  test.describe.configure({ timeout: 90_000 })
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: null,
          memberships: [],
          locale: null,
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: { pickerl57a: true, tyreStorage: true },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/count'), (route) =>
      route.fulfill(json({ count: 0 })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/locations'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-queue'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(json({ lock_date: '2026-01-31', invoice_prefix: 'RE-', next_invoice_number: 1000 })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [
        {
          id: 'part-1',
          sku: 'BRK-001',
          name: 'Brake Pad',
          brand: 'Bosch',
          price: 49.9,
          status: 'IN_STOCK',
          quantity_available: 4,
          warehouse_location: 'A-1',
          revision: 0,
        },
      ],
    })
  })

  for (const viewport of [
    { name: '375px', width: 375, height: 667 },
    { name: '390px', width: 390, height: 844 },
    { name: 'desktop', width: 1280, height: 800 },
  ] as const) {
    test(`WHEN listed pages are opened at ${viewport.name} in DE and EN THEN explanatory subtitles are absent`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      const subtitleChecks = [
        { slug: 'work-orders', path: '/workshop/orders', titleDe: deWorkshop.orders.list.title, titleEn: enWorkshop.orders.list.title, de: deWorkshop.orders.list.description, en: enWorkshop.orders.list.description },
        { slug: 'customers', path: '/customers', titleDe: deCustomers.list.title, titleEn: enCustomers.list.title, de: deCustomers.list.description, en: enCustomers.list.description },
        { slug: 'board', path: '/workshop/board', titleDe: deWorkshop.board.title, titleEn: enWorkshop.board.title, de: deWorkshop.board.description, en: enWorkshop.board.description },
        { slug: 'tyre-storage', path: '/workshop/tyre-storage', titleDe: deInventory.tyreStorage.list.title, titleEn: enInventory.tyreStorage.list.title, de: deInventory.tyreStorage.list.description, en: enInventory.tyreStorage.list.description },
        { slug: 'pick-list', path: '/workshop/pick-list', titleDe: deWorkshop.pick.queue.title, titleEn: enWorkshop.pick.queue.title, de: deWorkshop.pick.queue.description, en: enWorkshop.pick.queue.description },
        { slug: 'credit-notes', path: '/finance/credit-notes', titleDe: deFinance.creditNotes.list.title, titleEn: enFinance.creditNotes.list.title, de: deFinance.creditNotes.list.subtitle, en: enFinance.creditNotes.list.subtitle },
        { slug: 'settings', path: '/settings', titleDe: deSettings.page.title, titleEn: enSettings.page.title, de: deSettings.page.description, en: enSettings.page.description },
        { slug: 'inventory', path: '/inventory', titleDe: deInventory.partsList.title, titleEn: enInventory.partsList.title, de: deInventory.partsList.description, en: enInventory.partsList.description },
        { slug: 'dashboard', path: '/dashboard', titleDe: deCommon.dashboard.title, titleEn: enCommon.dashboard.title, de: deCommon.dashboard.description, en: enCommon.dashboard.description },
      ]

      for (const language of ['de', 'en'] as const) {
        for (const item of subtitleChecks) {
          await page.goto(item.path)
          await page.waitForLoadState('networkidle')
          await ensureUiLanguage(page, language)
          await expect(page.getByRole('heading', { level: 1, name: language === 'de' ? item.titleDe : item.titleEn })).toBeVisible()
          await expect(page.getByText(language === 'de' ? item.de : item.en)).toHaveCount(0)
          if (viewport.name === '375px') {
            await captureDocScreenshot(page, `aut-1033-s1-${item.slug}-${language}-375.png`, { fullPage: true })
          }
        }
      }
    })
  }

  for (const viewport of [
    { name: '390px', width: 390, height: 844 },
    { name: 'desktop', width: 1280, height: 800 },
  ] as const) {
    test(`WHEN onboarding card, settings lock date, credit-note detail, sidebar favorites and brake card are opened at ${viewport.name} in DE and EN THEN helper sentences are absent while distinctive data stays`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes/cn-1'), (route) =>
        route.fulfill(
          json({
            id: 'cn-1',
            creditNumber: 'GS-2026-0001',
            originalInvoiceId: 'inv-1',
            date: '2026-06-15T00:00:00.000Z',
            reason: 'Returned brake discs',
            status: 'FINALIZED',
            totalNet: 100,
            totalTax: 20,
            totalGross: 120,
            pdfGeneratedAt: '2026-06-15T10:00:00.000Z',
            version: 1,
            items: [],
          }),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-1'), (route) =>
        route.fulfill(json({ id: 'inv-1', invoice_number: 'RE-2026-0042', items: [] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1'), (route) =>
        route.fulfill(
          json({
            id: 'wo-1',
            order_number: 'WO-2026-0001',
            status: 'IN_PROGRESS',
            customer: { id: 'c-1', first_name: 'Max', last_name: 'Muster' },
            vehicle: { id: 'v-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-1' },
            tasks: [],
          }),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/measurements/brakes'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-device-sources'), (route) =>
        route.fulfill(json({ data: [] })),
      )

      for (const language of ['de', 'en'] as const) {
        const c = language === 'de' ? deCommon : enCommon
        const n = language === 'de' ? deNav : enNav
        const s = language === 'de' ? deSettings : enSettings
        const f = language === 'de' ? deFinance : enFinance
        const w = language === 'de' ? deWorkshop : enWorkshop

        await page.goto('/dashboard')
        await page.waitForLoadState('networkidle')
        await ensureUiLanguage(page, language)
        await expect(page.getByText(c.onboarding.title)).toBeVisible()
        await expect(page.getByText(c.onboarding.description)).toHaveCount(0)
        await expect(page.getByText(c.onboarding.steps.customers.description)).toHaveCount(0)
        await expect(page.getByText(n.favorites.empty)).toHaveCount(0)
        if (viewport.name === '390px' && language === 'de') {
          await captureDocScreenshot(page, 'aut-1033-s3-dashboard-onboarding-de-390.png', { fullPage: true })
        }

        await page.goto('/settings/finance')
        await page.waitForLoadState('networkidle')
        await expect(page.getByLabel(s.finance.fiscal.lockDate).first()).toBeVisible()
        await expect(page.getByText(s.finance.fiscal.lockDateHint)).toHaveCount(0)
        if (viewport.name === '390px' && language === 'de') {
          await captureDocScreenshot(page, 'aut-1033-s3-settings-lock-date-de-390.png', { fullPage: true })
        }

        await page.goto('/finance/credit-notes/cn-1')
        await page.waitForLoadState('networkidle')
        await expect(page.getByText('GS-2026-0001')).toBeVisible()
        await expect(page.getByText('Returned brake discs')).toBeVisible()
        await expect(page.getByText('15. Juni 2026')).toBeVisible()
        await expect(page.getByText(/€\s*120,00/)).toBeVisible()
        await expect(page.getByText(f.creditNotes.detail.finalizedHint)).toHaveCount(0)
        await expect(page.getByText(f.creditNotes.detail.draftEditHint)).toHaveCount(0)
        if (viewport.name === 'desktop') {
          await captureDocScreenshot(page, `aut-1033-s2-credit-note-detail-${language}-1280.png`, { fullPage: true })
        } else {
          await captureDocScreenshot(page, `aut-1033-s3-credit-note-detail-${language}-390.png`, { fullPage: true })
        }

        await page.goto('/workshop/orders/wo-1')
        await page.waitForLoadState('networkidle')
        await expect(page.getByText(w.measurementsSection.title)).toBeVisible()
        await expect(page.getByText(w.measurementsSection.description)).toHaveCount(0)
        if (viewport.name === '390px' && language === 'de') {
          await captureDocScreenshot(page, 'aut-1033-s3-brake-card-de-390.png', { fullPage: true })
        }
      }
    })
  }
})

test.describe('AUT-1036: Kompakte Texte follow-up (leftover subtitles and helper sentences)', () => {
  // Several full page loads with networkidle in two languages exceed the default 30s on slow runners.
  test.describe.configure({ timeout: 90_000 })
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: 'site-1',
          memberships: [{ tenantId: 'tenant-1', role: 'ADMIN' }],
          locale: null,
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: { pickerl57a: true, tyreStorage: true },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill(json([{ id: 'site-1', name: 'Wien Nord', code: 'WN', is_active: true }])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await mockCursorList(page, {
      path: '/api/purchase-orders',
      rows: [
        {
          id: 'po-1',
          po_number: 'PO-2026-0001',
          status: 'DRAFT',
          order_date: '2026-06-15T00:00:00.000Z',
          vendor: { id: 'v-1', name: 'Bosch Automotive' },
          items: [{ id: 'poi-1' }],
        },
      ],
    })
    await mockCursorList(page, {
      path: '/api/vendors',
      rows: [
        {
          id: 'v-1',
          name: 'Bosch Automotive',
          email: 'orders@bosch.example',
          phone: '+43 1 555 0100',
          brands: [],
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 10, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'member-1',
              email: 'owner@autocore.test',
              role: 'ADMIN',
              isActive: true,
              createdAt: '2026-06-01T08:00:00.000Z',
            },
          ],
          meta: { total: 1, page: 1, limit: 100, pageCount: 1 },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill(json([{ id: 'tote-1', code: 'TOTE-01', name: 'Box 1', type: 'staging_tote' }])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'wo-1',
              order_number: 'WO-2026-0001',
              status: 'IN_PROGRESS',
              createdAt: '2026-06-15T00:00:00.000Z',
              customer: { id: 'c-1', first_name: 'Max', last_name: 'Mustermann' },
              vehicle: { id: 'v-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-1' },
              tasks: [
                {
                  id: 'task-1',
                  title: 'Brake service',
                  status: 'IN_PROGRESS',
                  lineItems: [
                    {
                      id: 'li-1',
                      type: 'PART',
                      catalogItemId: 'part-1',
                      description: 'Brake Pad',
                      qty: 2,
                      unit_price: 49.9,
                    },
                  ],
                },
              ],
              parts: [
                {
                  id: 'wop-1',
                  catalog_item_id: 'part-1',
                  description: 'Brake Pad',
                  quantity_required: 2,
                  quantity_picked: 0,
                },
              ],
            },
          ],
          meta: { total: 1, page: 1, limit: 100, pageCount: 1 },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1'), (route) =>
      route.fulfill(
        json({
          id: 'wo-1',
          order_number: 'WO-2026-0001',
          status: 'INTAKE',
          stagingLocationId: 'tote-1',
          createdAt: '2026-06-15T00:00:00.000Z',
          customer: { id: 'c-1', first_name: 'Max', last_name: 'Mustermann' },
          vehicle: { id: 'v-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-1' },
          tasks: [
            {
              id: 'task-1',
              title: 'Brake service',
              status: 'IN_PROGRESS',
              lineItems: [
                {
                  id: 'li-1',
                  type: 'PART',
                  catalogItemId: 'part-1',
                  description: 'Brake Pad',
                  qty: 2,
                  unit_price: 49.9,
                },
              ],
            },
          ],
          parts: [
            {
              id: 'wop-1',
              catalog_item_id: 'part-1',
              description: 'Brake Pad',
              quantity_required: 2,
              quantity_picked: 0,
            },
          ],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in'), (route) =>
      route.fulfill(
        json({
          id: 'ci-1',
          workshop_order_id: 'wo-1',
          status: 'DRAFT',
          revision: 1,
          odometer: 45000,
          fuel_level: 50,
          items_left: null,
          key_count: 2,
          warning_lights: [],
          damage_markers_json: [],
          condition_json: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
          customer_signature_media_id: null,
          acknowledgement_version: null,
          completed_at: null,
          created_at: '2026-06-15T00:00:00.000Z',
          updated_at: '2026-06-15T00:00:00.000Z',
          inspection_id: 'insp-1',
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in/media'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-1/check-in/inspection'), (route) =>
      route.fulfill(
        json({
          id: 'insp-1',
          title: 'Annahme-Check',
          items: [{ id: 'item-1', label_snapshot: 'Warnweste', passed: null, notes: null }],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-compact-2'), (route) =>
      route.fulfill(
        json({
          id: 'inv-compact-2',
          status: 'ISSUED',
          invoice_number: 'RE-2026-0029',
          date: '2026-06-15T00:00:00.000Z',
          due_date: '2026-06-29T00:00:00.000Z',
          total_net: '80.00',
          total_tax: '16.00',
          total_gross: '96.00',
          tax_mode: 'STANDARD',
          workshop_order_id: 'wo-1',
          customer: {
            id: 'cust-1',
            type: 'PRIVATE',
            first_name: 'Max',
            last_name: 'Mustermann',
            company_name: null,
            email: 'max@example.com',
            phone: null,
          },
          items: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-compact-2/settlement'), (route) =>
      route.fulfill(
        json({
          invoiceId: 'inv-compact-2',
          invoiceStatus: 'ISSUED',
          rksvMode: 'REQUIRED_EXTERNAL_KASSE',
          outstanding: '96.00',
          payment: null,
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-compact-2/credit-notes'), (route) =>
      route.fulfill(
        json({
          originalInvoiceId: 'inv-compact-2',
          coverageStatus: 'NONE',
          creditedGross: '0.00',
          remainingGross: '96.00',
          creditNotes: [],
        }),
      ),
    )
  })

  for (const viewport of [
    { name: '375', width: 375, height: 667 },
    { name: '390', width: 390, height: 844 },
    { name: '1280', width: 1280, height: 800 },
  ] as const) {
    const attachForAllSurfaces = viewport.name !== '390'

    test(`WHEN purchase-orders, vendors, and purchase-bills are opened at ${viewport.name}px in DE and EN THEN subtitles are absent while row data stays`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      for (const language of ['de', 'en'] as const) {
        const f = language === 'de' ? deFinance : enFinance

        await page.goto('/purchase-orders')
        await page.waitForLoadState('networkidle')
        await ensureUiLanguage(page, language)
        await expect(page.getByRole('heading', { level: 1, name: f.purchaseOrders.list.title })).toBeVisible()
        await expect(page.getByText(f.purchaseOrders.list.subtitle)).toHaveCount(0)
        await expect(page.getByText('Bosch Automotive')).toBeVisible()
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-po-list-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }

        await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill({ json: [] }))
        await page.goto('/vendors')
        await page.waitForLoadState('networkidle')
        await expect(page.getByRole('heading', { level: 1, name: f.vendors.list.title })).toBeVisible()
        await expect(page.getByText(f.vendors.list.subtitle)).toHaveCount(0)
        await expect(page.getByText('Bosch Automotive')).toBeVisible()
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-vendors-list-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }

        await page.goto('/purchase-bills')
        await page.waitForLoadState('networkidle')
        await expect(page.getByRole('heading', { level: 1, name: f.purchaseBills.list.title })).toBeVisible()
        await expect(page.getByText(f.purchaseBills.list.subtitle)).toHaveCount(0)
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-purchase-bills-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }
      }
    })

    test(`WHEN team, import history, check-in, save-view dialog, pick drawer, and invoice billing card open at ${viewport.name}px in DE and EN THEN helper sentences are absent while distinctive data stays`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      for (const language of ['de', 'en'] as const) {
        const c = language === 'de' ? deCommon : enCommon
        const s = language === 'de' ? deSettings : enSettings
        const w = language === 'de' ? deWorkshop : enWorkshop

        await page.goto('/settings/team')
        await page.waitForLoadState('networkidle')
        await ensureUiLanguage(page, language)
        await expect(page.getByText(removedTeamDescription[language])).toHaveCount(0)
        await expect(page.getByText('owner@autocore.test')).toBeVisible()
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-settings-team-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }

        await page.goto('/settings/data-import')
        await page.waitForLoadState('networkidle')
        await page.getByRole('tab', { name: s.dataImport.view.history }).click()
        await expect(page.getByText(s.dataImport.history.description)).toHaveCount(0)
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-import-history-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }

        await page.goto('/workshop/orders/wo-1/check-in')
        await page.waitForLoadState('networkidle')
        await expect(page.getByText('Warnweste')).toBeVisible()
        await expect(page.getByText(w.checkIn.inspection.description)).toHaveCount(0)
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-check-in-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }

        await page.goto('/purchase-orders')
        await page.waitForLoadState('networkidle')
        const saveAria = c.savedViews.saveAria.replace('{{title}}', (language === 'de' ? deFinance : enFinance).purchaseOrders.list.saveViewTitle)
        await page.getByRole('button', { name: saveAria }).click()
        const saveDialog = page.getByRole('dialog', { name: c.savedViews.title })
        await expect(saveDialog).toBeVisible()
        await expect(saveDialog.getByText(c.savedViews.description)).toHaveCount(0)
        if (attachForAllSurfaces) {
          await testInfo.attach(`aut-1036-save-view-${language}-${viewport.name}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          })
        }
        await page.keyboard.press('Escape')

        await page.goto('/workshop/pick-list')
        await page.waitForLoadState('networkidle')
        await page.getByText('WO-2026-0001').click()
        await expect(page.getByText(w.pick.drawer.title)).toBeVisible()
        await expect(page.getByRole('combobox')).toContainText('TOTE-01 - Box 1')
        await expect(page.getByText(w.pick.drawer.description)).toHaveCount(0)
        await expect(page.getByText(w.pick.drawer.chooseTote)).toHaveCount(0)
        await testInfo.attach(`aut-1036-pick-drawer-${language}-${viewport.name}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
        await page.keyboard.press('Escape')

        await page.goto('/sales/invoices/inv-compact-2')
        await page.waitForLoadState('networkidle')
        await expect(
          page.getByText(
            (language === 'de' ? deFinance : enFinance).settlement.outstanding.replace('{{amount}}', '€ 96,00'),
          ),
        ).toBeVisible()
        await expect(
          page.getByText(language === 'de' ? /für die Werkstattrechnung/ : /for the workshop invoice/),
        ).toHaveCount(0)
        await testInfo.attach(`aut-1036-invoice-settlement-${language}-${viewport.name}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      }
    })
  }
})

test.describe('AUT-1063: Kompakte Texte third leftover set (1280px and 375px)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
      route.fulfill(
        json({
          data: [
          {
            id: 'veh-list',
            name: 'Vehicles List',
            sourceKey: 'vehicles',
            sourceLabel: 'Vehicles',
            href: '/vehicles',
            displayType: 'list',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'veh-total',
            name: 'Vehicles Total',
            sourceKey: 'vehicles',
            sourceLabel: 'Vehicles',
            href: '/vehicles',
            displayType: 'metric',
            metricCalculation: 'count',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: 'site-1',
          memberships: [],
          locale: 'de',
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill(json([{ id: 'site-1', name: 'Wien' }])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaners'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'loaner-1',
              siteId: 'site-1',
              vehicleId: 'veh-1',
              displayName: 'Golf Ersatz',
              status: 'AVAILABLE',
              dailyRateCents: null,
              insuranceNote: null,
              active: true,
              createdAt: '2026-10-01T10:00:00.000Z',
              updatedAt: '2026-10-01T10:00:00.000Z',
              vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-LOAN 1', vin: null },
            },
          ],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/loaner-bookings'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              key: 'm1',
              period: '2026-10',
              mechanic_id: 'm1',
              mechanic_name: 'Müller',
              available_hours: '10.00',
              clocked_hours: '7.50',
              sold_hours: '6.00',
              labor_net_revenue: '100.00',
              parts_net_revenue: '25.50',
              fees_net_revenue: '31.00',
              utilisation_percent: '75.00',
              productivity_percent: '80.00',
              closed_orders: 2,
              average_net_revenue_per_order: '125.50',
              open_labor_entry_count: 0,
            },
          ],
          totals: {
            key: 'total',
            period: '2026-10',
            mechanic_id: null,
            mechanic_name: null,
            available_hours: '10.00',
            clocked_hours: '7.50',
            sold_hours: '6.00',
            labor_net_revenue: '100.00',
            parts_net_revenue: '25.50',
              fees_net_revenue: '31.00',
            utilisation_percent: '75.00',
            productivity_percent: '80.00',
            closed_orders: 2,
            average_net_revenue_per_order: '125.50',
            open_labor_entry_count: 0,
          },
          meta: {
            from: '2026-10-01',
            to: '2026-10-31',
            timezone: 'Europe/Vienna',
            groupBy: 'mechanic',
            unassigned_mechanic_count: 0,
            unassigned_orders: [],
          },
          parts_turnover: {
            issued_cost: '40.00',
            workshop_issued_cost: '25.00',
            counter_issued_cost: '15.00',
            average_stock_value: '200.00',
            turnover: '0.20',
            unvalued_stock_item_count: 0,
            slow_movers: [],
          },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'vs-1',
              make: 'Audi',
              model: 'A4',
              year: 2021,
              vin: 'WAUZZZ8K9BA000001',
              plate: 'W-100AA',
              color: 'Blau',
              stock_status: 'RESERVED',
            },
          ],
          meta: { total: 1, page: 1, limit: 10, pageCount: 1 },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      route.fulfill(
        json({
          data: [{ id: 'v1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-1', vin: 'WVWZZZ1KZBW000001' }],
          meta: { total: 1, page: 1, limit: 50, pageCount: 1 },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill(json([])),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              key: 'op-1',
              itemId: 'item-1',
              sku: 'VERY-LONG-SUPPLIER-SKU-0001',
              state: 'APPLIED',
              kind: 'RETAIL_PRICE',
              expectedRevision: 1,
              retail_price: '12.00',
              basis_retail_price: '10.00',
              acceptedAt: '2026-10-01T10:00:00.000Z',
              finalAt: '2026-10-01T10:00:05.000Z',
              errorCode: null,
            },
          ],
          meta: { next_cursor: null },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              id: 'item-1',
              sku: 'VERY-LONG-SUPPLIER-SKU-0001',
              name: 'Ölfilter',
              brand: 'Bosch',
              quantity: '5',
              retail_price: '12.00',
              cost_price: '6.00',
              status: 'ACTIVE',
            },
          ],
          meta: { total: 1, page: 1, limit: 50, pageCount: 1 },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              version_id: 'ver-1',
              estimate_number: 'KV-2026-0001',
              version: 1,
              status: 'SENT',
              order_id: 'wo-1',
              order_number: 'WO-2026-0001',
              customer_id: 'cust-1',
              customer_name: 'Muster GmbH',
              vehicle_plate: 'W-123AB',
              sent_at: '2026-10-01T08:00:00.000Z',
              valid_until: '2026-10-15T08:00:00.000Z',
              decided_at: null,
              total_gross: '120.00',
            },
          ],
          meta: { page_size: 25, next_cursor: null },
        }),
      ),
    )
  })

  for (const viewport of [
    { name: '1280', width: 1280, height: 800 },
    { name: '375', width: 375, height: 812 },
  ] as const) {
    test(`WHEN loaner vehicles, KPIs, vehicle stock, and settings open at ${viewport.name}px THEN subtitles and card descriptions are absent`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      await page.goto('/workshop/loaner-vehicles')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { level: 1, name: deWorkshop.loaner.title })).toBeVisible()
      await expect(page.getByText(deWorkshop.loaner.description)).toHaveCount(0)
      await testInfo.attach(`aut-1063-loaner-vehicles-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.goto('/workshop/reports/kpis')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { level: 1, name: deReports.workshopKpi.pageTitle })).toBeVisible()
      await expect(page.getByText(deReports.workshopKpi.pageDescription)).toHaveCount(0)
      await expect(page.getByText('Zeitzone: Europe/Vienna · 0 ohne Standort')).toBeVisible()
      await testInfo.attach(`aut-1063-workshop-kpis-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.goto('/vehicle-stock')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { level: 1, name: deVehicleStock.stockList.title })).toBeVisible()
      await expect(page.getByText(deVehicleStock.stockList.description)).toHaveCount(0)
      await testInfo.attach(`aut-1063-vehicle-stock-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.goto('/settings')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { level: 1, name: deSettings.page.title })).toBeVisible()
      await expect(page.getByText('Werkstatt-Arbeitsplätze und ihre Reihenfolge verwalten.')).toHaveCount(0)
      await testInfo.attach(`aut-1063-settings-overview-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN dashboard, inventory price changes, and estimates open at ${viewport.name}px THEN repeated subtitles/actions are removed and filters collapse`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      await page.goto('/dashboard')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { level: 1, name: deCommon.dashboard.title })).toBeVisible()
      const widgetsGrid = page.locator('.dashboard-widgets-grid')
      await expect(widgetsGrid.getByText('Fahrzeuge Liste')).toBeVisible()
      await expect(widgetsGrid.getByText('Fahrzeuge Gesamt')).toBeVisible()
      await expect(widgetsGrid.getByText(deCommon.dashboard.loadingWidget)).toHaveCount(0)
      await expect(widgetsGrid.getByText(deCommon.dashboard.sources.vehicles, { exact: true })).toHaveCount(0)
      await expect(page.locator('p.text-xs.text-muted-foreground', { hasText: /^Fahrzeuge$/ })).toHaveCount(0)
      await widgetsGrid.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-1063-dashboard-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.goto('/inventory')
      await page.waitForLoadState('networkidle')
      const pricePanel = page.getByRole('region', { name: deInventory.bulk.adjustPrice.discovery.panelHeading })
      await expect(pricePanel).toBeVisible()
      const showPriceDetails = pricePanel.getByRole('button', { name: deInventory.bulk.adjustPrice.discovery.showDetails })
      if (await showPriceDetails.isVisible()) await showPriceDetails.click()
      const markSeenBtn = pricePanel.getByRole('button', { name: deInventory.bulk.adjustPrice.discovery.markSeen })
      await expect(markSeenBtn).toBeVisible()
      await expect(markSeenBtn).toHaveText('')
      await expect(pricePanel.getByText(deInventory.bulk.adjustPrice.states.applied)).toHaveClass(/border-success\/30/)
      await testInfo.attach(`aut-1063-inventory-price-changes-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.goto('/workshop/estimates')
      await page.waitForLoadState('networkidle')
      const filterToggle = page.getByTestId('estimate-filters-toggle')
      await expect(filterToggle).toBeVisible()
      await expect(filterToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.locator('#estimate-secondary-filters')).toBeHidden()
      await testInfo.attach(`aut-1063-estimates-list-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-empty'), (route) =>
        route.fulfill(
          json({
            id: 'wo-empty',
            order_number: 'WO-2026-0099',
            status: 'SCHEDULED',
            promised_time: null,
            assigned_mechanic_id: null,
            bay_id: null,
            odometer: null,
            fuel_level: null,
            customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', company_name: null, email: null, phone: null },
            vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-1', vin: null },
            tasks: [],
          }),
        ),
      )
      await page.goto('/workshop/orders/wo-empty')
      await page.waitForLoadState('networkidle')
      const woHeader = page.locator('header').filter({ hasText: 'WO-2026-0099' })
      await expect(woHeader.getByText(deWorkshop.orderHeader.noScheduleOrAssignment)).toBeVisible()
      await expect(woHeader.getByText(/Nicht gesetzt/)).toHaveCount(0)
      await expect(woHeader.getByText(/Nicht zugewiesen/)).toHaveCount(0)
      await testInfo.attach(`aut-1063-work-order-header-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

test.describe('AUT-1111: Kompakte Texte leftovers (non-settings pages)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-custom-fields-enabled', 'true')
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: 'site-1',
          memberships: [],
          locale: 'de',
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: {
            nova: true,
            pickerl57a: true,
            kaufvertragAt: true,
            willhabenExport: true,
          },
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill(
        json([
          {
            id: 'site-1',
            name: 'Default Workshop',
            legalEntityId: 'le-1',
            legalEntityName: 'Pilotkunde GmbH',
            isActive: true,
          },
        ]),
      ),
    )
    await mockCursorList(page, { path: '/api/sales-orders', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
      route.fulfill(
        json({
          id: 'cust-1',
          type: 'PRIVATE',
          first_name: 'Anna',
          last_name: 'Muster',
          company_name: null,
          email: 'anna@example.com',
          phone: '+43660123456',
          vehicles: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1/communication-preferences'), (route) =>
      route.fulfill(
        json({
          preferences: [],
          controller_legal_entity_id: 'le-1',
          controller_legal_entity_name: 'Pilotkunde GmbH',
          revision: 1,
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1/communication-history'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) =>
      route.fulfill(
        json({
          id: 'veh-1',
          make: 'Audi',
          model: 'A4',
          year: 2022,
          plate: 'W-1111A',
          vin: null,
          engine_code: null,
          first_registration_date: null,
          co2_wltp_g_km: null,
          co2_nedc_g_km: null,
          typenschein_no: null,
          nova_class: null,
          emission_class: null,
          pickerl_due: null,
          customer: null,
          sales: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/parties'), (route) =>
      route.fulfill(json({ data: [] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) =>
      route.fulfill(json([])),
    )
  })

  for (const viewport of [
    { name: '375', width: 375, height: 812 },
    { name: '1280', width: 1280, height: 800 },
  ] as const) {
    test(`WHEN non-settings pages, vehicle detail, and custom fields settings open at ${viewport.name}px in DE and EN THEN leftover subtitles, repeated edit hints, and long NoVA copy are gone`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      for (const language of ['de', 'en'] as const) {
        const salesLocale = language === 'de' ? deSales : enSales
        const vehiclesLocale = language === 'de' ? deVehicles : enVehicles
        const customersLocale = language === 'de' ? deCustomers : enCustomers
        const settingsLocale = language === 'de' ? deSettings : enSettings
        const commonLocale = language === 'de' ? deCommon : enCommon

        await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
          route.fulfill(json({ data: [] })),
        )
        await page.goto('/sales-orders')
        await ensureUiLanguage(page, language)
        await expect(page.getByRole('heading', { level: 1, name: salesLocale.orders.list.title })).toBeVisible()
        await expect(page.getByRole('link', { name: salesLocale.orders.list.newOrder })).toBeVisible()
        await expect(page.getByText(commonLocale.dataTable.noResults)).toBeVisible()
        await expect(page.getByText(salesLocale.orders.list.description)).toHaveCount(0)
        await testInfo.attach(`aut-1111-sales-orders-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/vehicles/pickerl-due')
        await expect(page.getByRole('heading', { level: 1, name: vehiclesLocale.pickerlDue.title })).toBeVisible()
        await expect(page.getByRole('button', { name: vehiclesLocale.pickerlDue.exportCsv })).toBeVisible()
        await expect(page.getByText(vehiclesLocale.pickerlDue.description)).toHaveCount(0)
        await testInfo.attach(`aut-1111-pickerl-due-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/customers/cust-1?tab=consent')
        const consentHeading = page.getByRole('heading', { name: customersLocale.consent.title })
        await expect(consentHeading).toBeVisible()
        await expect(page.getByText(customersLocale.consent.emptyHistory)).toBeVisible()
        await expect(page.getByText(customersLocale.consent.description)).toHaveCount(0)
        await consentHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1111-customer-consent-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/vehicles/veh-1')
        const partiesHeading = page.getByRole('heading', { name: vehiclesLocale.parties.title })
        await expect(partiesHeading).toBeVisible()
        await expect(page.getByRole('button', { name: vehiclesLocale.parties.add })).toBeVisible()
        await expect(page.getByText(vehiclesLocale.parties.subtitle)).toHaveCount(0)
        await expect(page.getByText(commonLocale.inlineEdit.emptyText)).toHaveCount(0)
        await partiesHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1111-vehicle-parties-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        const regulatoryHeading = page.getByText(
          language === 'de' ? 'Zulassung & Emissionen' : 'Registration & emissions',
          { exact: true },
        )
        await regulatoryHeading.scrollIntoViewIfNeeded()
        await expect(regulatoryHeading).toBeVisible()
        await testInfo.attach(`aut-1111-vehicle-regulatory-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        const novaSection = page.getByRole('region', { name: vehiclesLocale.novaPreview.title })
        await novaSection.scrollIntoViewIfNeeded()
        await expect(novaSection).toBeVisible()
        await expect(novaSection.getByText(/^(Erstzulassung|First registration):/)).toHaveCount(0)
        await expect(novaSection.getByRole('radio', { name: vehiclesLocale.novaPreview.modeStandard })).toBeVisible()
        await expect(novaSection.getByRole('radio', { name: vehiclesLocale.novaPreview.modeEuUsedM1 })).toBeVisible()
        await testInfo.attach(`aut-1111-vehicle-detail-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/settings/custom-fields')
        const customFieldsHeading = page.getByRole('heading', {
          level: 1,
          name: settingsLocale.tabs.customFields,
        })
        await expect(customFieldsHeading).toBeVisible()
        await expect(page.getByRole('button', { name: settingsLocale.customFields.newField })).toBeVisible()
        await expect(page.getByText(settingsLocale.customFields.empty)).toBeVisible()
        await expect(page.getByText(settingsLocale.customFields.legalNotice)).toHaveCount(0)
        await customFieldsHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1111-settings-custom-fields-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
    })
  }
})

test.describe('AUT-1112: Kompakte Texte leftovers (per-row repeats and empty-state sentences)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-active-site-id', 'site-1')
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill(
        json({
          userId: 'user-1',
          email: 'admin@example.com',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'ADMIN',
          activeSiteId: 'site-1',
          memberships: [],
          locale: 'de',
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: {
            nova: true,
            pickerl57a: true,
            kaufvertragAt: true,
            willhabenExport: true,
          },
        }),
      ),
    )
    const sites = [
      { id: 'site-1', code: 'VW', name: 'Vienna Workshop', legalEntityId: 'le-1', legalEntityName: 'Pilotkunde GmbH', isActive: true },
      { id: 'site-2', code: 'GB', name: 'Graz Branch', legalEntityId: 'le-1', legalEntityName: 'Pilotkunde GmbH', isActive: true },
    ]
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(sites)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json(sites)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) => route.fulfill(json({ data: [] })))

    await mockCursorList(page, {
      path: '/api/vehicles',
      rows: [
        {
          id: 'veh-unassigned',
          make: 'Skoda',
          model: 'Octavia',
          year: 2022,
          vin: 'TMBJJ7NE0M0123456',
          plate: 'W-1111A',
          customer: null,
        },
      ],
    })

    const sentEstimate = {
      version_id: 'ver-1',
      estimate_number: 'KV-2026-0001',
      version: 1,
      status: 'SENT',
      order_id: 'wo-1',
      order_number: 'WO-2026-0001',
      customer_id: 'cust-1',
      customer_name: 'Muster GmbH',
      vehicle_plate: 'W-123AB',
      sent_at: '2026-10-01T08:00:00.000Z',
      valid_until: '2026-10-15T08:00:00.000Z',
      decided_at: null,
      total_gross: '500.00',
    }
    const approvedEstimate = {
      ...sentEstimate,
      version_id: 'ver-2',
      estimate_number: 'KV-2026-0002',
      status: 'APPROVED',
      decided_at: '2026-10-02T08:00:00.000Z',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
      const url = new URL(route.request().url())
      const status = url.searchParams.get('status')
      const rows = status === 'SENT' ? [sentEstimate] : [sentEstimate, approvedEstimate]
      return route.fulfill(json({ data: rows, meta: { page_size: 25, next_cursor: null } }))
    })

    // Invoices and sales orders are mocked per-navigation via mockCursorList in the test loop.

    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
      route.fulfill(
        json([
          {
            id: 'tr-1',
            transferNumber: 'TR-2026-0001',
            fromSiteId: 'site-1',
            fromSiteName: 'Vienna Workshop',
            toSiteId: 'site-2',
            toSiteName: 'Graz Branch',
            status: 'REQUESTED',
            version: 1,
            createdAt: '2026-10-01T08:00:00.000Z',
            lines: [{ id: 'line-1', requestedQty: 2 }],
          },
        ]),
      ),
    )

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-empty'), (route) =>
      route.fulfill(
        json({
          id: 'veh-empty',
          make: 'Audi',
          model: 'A4',
          year: 2022,
          plate: 'W-1111A',
          vin: null,
          engine_code: null,
          first_registration_date: null,
          co2_wltp_g_km: null,
          co2_nedc_g_km: null,
          typenschein_no: null,
          nova_class: null,
          emission_class: null,
          pickerl_due: null,
          open_due_dates: [],
          customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster' },
          sales: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-empty/parties'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-empty/inspection-records'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-empty/pickerl-open-order'), (route) => route.fulfill(json(null)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-empty'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json({ data: [], meta: { total: 0 } })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ bays: [], mechanics: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill(json({ data: [] })))

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-empty'), (route) =>
      route.fulfill(
        json({
          id: 'wo-empty',
          order_number: 'WO-2026-0099',
          status: 'SCHEDULED',
          promised_time: null,
          assigned_mechanic_id: null,
          bay_id: null,
          odometer: null,
          fuel_level: null,
          customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', company_name: null, email: null, phone: null },
          vehicle: { id: 'veh-empty', make: 'Audi', model: 'A4', year: 2022, plate: 'W-1111A', vin: null },
          tasks: [],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/wo-empty/measurements'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/wo-empty/tyre-measurements'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/wo-empty/tyre-measurements/media'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-empty/warranty-claims'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0 } })),
    )
  })

  for (const viewport of [
    { name: '375', width: 375, height: 812 },
    { name: '1280', width: 1280, height: 800 },
  ] as const) {
    test(`WHEN lists are filtered/scoped and detail sections are empty at ${viewport.name}px in DE and EN THEN per-row repeats and empty-state sentences are gone`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })

      for (const language of ['de', 'en'] as const) {
        const vehiclesLocale = language === 'de' ? deVehicles : enVehicles
        const workshopLocale = language === 'de' ? deWorkshop : enWorkshop
        const inventoryLocale = language === 'de' ? deInventory : enInventory
        const enumsLocale = language === 'de' ? deEnums : enEnums

        // 1. Vehicle list: unassigned row uses quiet em dash, not "Nicht zugewiesen" / "Unassigned"
        await page.goto('/vehicles')
        await ensureUiLanguage(page, language)
        await expect(page.getByText('Skoda Octavia')).toBeVisible()
        await expect(page.getByText(vehiclesLocale.shared.unassigned)).toHaveCount(0)
        await expect(page.getByText('—')).toBeVisible()
        await testInfo.attach(`aut-1112-vehicle-list-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        // 2. Estimates: filtered to SENT omits repeated badge; ALL keeps mixed badges
        await page.goto('/workshop/estimates')
        await expect(page.getByText('KV-2026-0001')).toBeVisible()
        await expect(page.getByText(enumsLocale.status.SENT, { exact: true })).toHaveCount(1)
        await testInfo.attach(`aut-1112-estimates-filtered-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/workshop/estimates?status=ALL')
        await expect(page.getByText('KV-2026-0002')).toBeVisible()
        await expect(page.getByText(enumsLocale.status.SENT, { exact: true })).toHaveCount(2)
        await expect(page.getByText(enumsLocale.status.APPROVED, { exact: true })).toHaveCount(2)
        await testInfo.attach(`aut-1112-estimates-all-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        const customer = { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster' }
        const issuedInvoice = {
          id: 'inv-1',
          invoice_number: 'RE-2026-0001',
          status: 'ISSUED',
          date: '2026-10-01T00:00:00.000Z',
          due_date: '2026-10-15T00:00:00.000Z',
          total_gross: '120.00',
          paid_amount: '0.00',
          outstanding_amount: '120.00',
          customer,
        }
        const draftInvoice = { ...issuedInvoice, id: 'inv-2', invoice_number: 'RE-D-0002', status: 'DRAFT' }

        // 3. Invoices: filtered to ISSUED shows status once in toolbar and omits repeated row badge; unfiltered keeps mixed badges
        await mockCursorList(page, { path: '/api/sales/invoices', rows: [issuedInvoice] })
        await page.goto('/sales/invoices?filter_status=ISSUED')
        await expect(page.getByText('RE-2026-0001')).toBeVisible()
        const openLabel = (language === 'de' ? deSales : enSales).invoices.paymentState.open
        await expect(page.getByTestId('status-filter-chip-ISSUED')).toHaveText(openLabel)
        await expect(page.locator('[data-table-row]').getByText(openLabel, { exact: true })).toHaveCount(0)
        await testInfo.attach(`aut-1112-invoices-filtered-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await mockCursorList(page, { path: '/api/sales/invoices', rows: [issuedInvoice, draftInvoice] })
        await page.goto('/sales/invoices')
        await expect(page.getByText('RE-D-0002')).toBeVisible()
        await expect(page.locator('[data-table-row]').getByText(openLabel, { exact: true })).toBeVisible()
        await expect(page.getByText(enumsLocale.status.DRAFT, { exact: true })).toBeVisible()
        await testInfo.attach(`aut-1112-invoices-all-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        const confirmedOrder = {
          id: 'so-1',
          order_number: 'SO-2026-0001',
          status: 'CONFIRMED',
          customer_id: 'cust-1',
          customer,
          vehicle: null,
          total_amount: '250.00',
          items: [],
          invoice: null,
          createdAt: '2026-10-01T00:00:00.000Z',
        }
        const draftOrder = { ...confirmedOrder, id: 'so-2', order_number: 'SO-2026-0002', status: 'DRAFT' }

        // 4. Sales orders: filtered to CONFIRMED shows status once in toolbar and omits repeated row badge; unfiltered keeps mixed badges
        await mockCursorList(page, { path: '/api/sales-orders', rows: [confirmedOrder] })
        await page.goto('/sales-orders?filter_status=CONFIRMED')
        await expect(page.getByText('SO-2026-0001')).toBeVisible()
        await expect(page.getByTestId('sales-order-quick-filter-CONFIRMED')).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByText(enumsLocale.status.CONFIRMED, { exact: true })).toHaveCount(1)
        await testInfo.attach(`aut-1112-sales-orders-filtered-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await mockCursorList(page, { path: '/api/sales-orders', rows: [confirmedOrder, draftOrder] })
        await page.goto('/sales-orders')
        await expect(page.getByText('SO-2026-0002')).toBeVisible()
        // Quick filter button plus row badge each.
        await expect(page.getByText(enumsLocale.status.CONFIRMED, { exact: true })).toHaveCount(2)
        await expect(page.getByText(enumsLocale.status.DRAFT, { exact: true })).toHaveCount(2)
        await testInfo.attach(`aut-1112-sales-orders-all-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        // 5. Stock transfers: the active site is still named (AUT-1282), otherwise "Von" shows only dashes
        await page.goto('/stock-transfers')
        await expect(page.getByText('TR-2026-0001')).toBeVisible()
        await expect(page.locator('main').getByText('Vienna Workshop').first()).toBeVisible()
        if (viewport.width >= 640) {
          await expect(page.locator('main').getByText('Graz Branch')).toBeVisible()
        }
        await testInfo.attach(`aut-1112-stock-transfers-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        // 6. Vehicle detail empty sections: no empty-state sentences, scroll each section into view
        await page.goto('/vehicles/veh-empty')
        const tyreSetsHeading = page.getByRole('heading', { name: inventoryLocale.tyreStorage.summary.title })
        const warrantyHeading = page.getByRole('heading', { name: vehiclesLocale.gewaehrleistungSection.title })
        const partiesHeading = page.getByRole('heading', { name: vehiclesLocale.parties.title })
        const dueDatesHeading = page.getByText(vehiclesLocale.openDueDates.title, { exact: true })
        await expect(tyreSetsHeading).toBeVisible()
        await expect(warrantyHeading).toBeVisible()
        await expect(partiesHeading).toBeVisible()
        await expect(dueDatesHeading).toBeVisible()
        await expect(page.getByText(vehiclesLocale.openDueDates.empty)).toHaveCount(0)
        await expect(page.getByText(vehiclesLocale.parties.empty)).toHaveCount(0)
        await expect(page.getByText(inventoryLocale.tyreStorage.summary.empty)).toHaveCount(0)
        await expect(page.getByText(vehiclesLocale.pickerlSection.empty)).toHaveCount(0)
        await expect(page.getByText(vehiclesLocale.gewaehrleistungSection.noSale)).toHaveCount(0)
        await tyreSetsHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1112-vehicle-detail-empty-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        await warrantyHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1112-vehicle-detail-empty-warranty-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        await dueDatesHeading.scrollIntoViewIfNeeded()
        await testInfo.attach(`aut-1112-vehicle-detail-empty-lower-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        // 7. WO detail empty brake & tyre measurements + Garantie/Kulanz tab
        await page.goto('/workshop/orders/wo-empty')
        await expect(page.getByRole('heading', { level: 1, name: 'WO-2026-0099' })).toBeVisible()
        await expect(page.getByText(workshopLocale.measurementsSection.empty)).toHaveCount(0)
        await expect(page.getByText(workshopLocale.tyreReport.empty)).toHaveCount(0)
        await testInfo.attach(`aut-1112-wo-detail-empty-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto('/workshop/orders/wo-empty/garantie-kulanz')
        await expect(page.getByRole('heading', { level: 1, name: workshopLocale.warrantyClaimsPage.title })).toBeVisible()
        await expect(page.getByText(workshopLocale.warranty.list.empty)).toHaveCount(0)
        await expect(page.getByText(workshopLocale.warrantyClaimsPage.selectOrCreate)).toHaveCount(0)
        await testInfo.attach(`aut-1112-wo-garantie-empty-${language}-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
    })
  }
})
