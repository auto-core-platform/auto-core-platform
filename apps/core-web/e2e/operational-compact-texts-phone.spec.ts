import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { DE_AGENT } from './helpers/de-agent'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_VEHICLES } from './helpers/de-vehicles'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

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
              { code: 'VEHICLE_CLASS_ASSUMED_M1', message: 'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.' },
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
    await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill({ json: { siteId: 'site-1', utilisationTargetPercent: null, productivityTargetPercent: null } }))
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
          throughput: { periods: [], totals: { period: 'Gesamt', completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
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
      // The count metric names its source in German (AUT-2449); the list widget has no source subtitle.
      await expect(widgetsGrid.getByText(deCommon.dashboard.sources.vehicles, { exact: true }).first()).toBeVisible()
      await expect(widgetsGrid.getByText(/^vehicles$/i)).toHaveCount(0)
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
