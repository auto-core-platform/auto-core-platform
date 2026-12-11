import { test, expect, type Page } from '@playwright/test'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockAccountingProfile, createMockBrand, createMockLegalEntity } from './utils/mock-factories'
import { controlsOutsideTheirCard, controlsShorterThan44, expectNoPageScroll, pageOverflow, PHONE_WIDTHS } from './utils/phone-layout'

/** AUT-752: page content never widens the page at 375/390px; wide tables scroll inside their own container. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const site = { id: 'site-1', code: 'WIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'Demo GmbH' }

const kpiRow = (key: string, mechanic: string | null) => ({
  key,
  mechanic_id: mechanic ? key : null,
  mechanic_name: mechanic,
  period: '2026-10-01 – 2026-10-27',
  available_hours: '160.00',
  clocked_hours: '131.50',
  sold_hours: '142.25',
  labor_net_revenue: '12450.00',
  parts_net_revenue: '8120.50',
  fees_net_revenue: '310.00',
  utilisation_percent: '82.19',
  productivity_percent: '108.17',
  closed_orders: 38,
  average_net_revenue_per_order: '541.59',
  open_labor_entry_count: 2,
})
const kpiReport = {
  data: [kpiRow('m1', 'Max Mechaniker'), kpiRow('m2', 'Erika Werkstatt')],
  totals: kpiRow('total', null),
  meta: { from: '2026-10-01', to: '2026-10-27', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
  parts_turnover: {
    issued_cost: '9120.00',
    workshop_issued_cost: '7000.00',
    counter_issued_cost: '2120.00',
    average_stock_value: '30400.00',
    turnover: '0.30',
    unvalued_stock_item_count: 0,
    slow_movers: [
      { catalog_item_id: 'c1', sku: 'BRK-0001', name: 'Bremsscheibe vorne Octavia III 288 mm belüftet', quantity_on_hand: '12.000', stock_value: '540.00', days_since_last_issue: 212, last_receipt_date: '2026-01-15' },
      { catalog_item_id: 'c2', sku: 'FLT-0042', name: 'Innenraumfilter mit Aktivkohle', quantity_on_hand: '40.000', stock_value: '320.00', days_since_last_issue: null, last_receipt_date: '2026-01-15' },
    ],
  },
  open_labor_entries: [],
}

const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: weekday >= 6, openTime: '07:30', closeTime: '17:00' }))
const holidays = [
  { id: 'h1', name: 'Staatsfeiertag', observedOn: '2026-05-01', repeatsAnnually: true, isClosed: true, source: 'IMPORTED' },
  { id: 'h2', name: 'Betriebsausflug Werkstatt', observedOn: '2026-06-12', repeatsAnnually: false, isClosed: false, openTime: '07:30', closeTime: '12:00', source: 'MANUAL' },
]

const locationTree = [
  {
    id: 'loc-qa',
    name: 'QA Bin MAIN 01 (AUT-861 transfer test)',
    code: 'QA-BIN-MAIN-01',
    type: 'bin',
    children: [],
  },
  {
    id: 'loc-1',
    name: 'Hauptlager Wien Simmering',
    code: 'WH-VIE-01',
    type: 'warehouse',
    children: [
      { id: 'loc-2', name: 'Regal Reifen und Räder Saisonware', code: 'A-01-REIFEN', type: 'shelf', children: [{ id: 'loc-3', name: 'Fach 12 Winterreifen Kundenlager Halle Nord', code: 'A-01-12-W-N3', type: 'bin', children: [] }] },
    ],
  },
]
const laborCategories = {
  data: [
    {
      id: 'lc-1',
      name: 'Fahrwerk und Federung',
      description: null,
      sort_order: 1,
      parent_id: null,
      default_hourly_rate: 95,
      is_active: true,
      children: [
        { id: 'lc-2', name: 'Radaufhängung und Stoßdämpfer vorne', description: null, sort_order: 1, parent_id: 'lc-1', default_hourly_rate: 95, is_active: true },
        { id: 'lc-3', name: 'Suspension Spezialwerkzeug', description: null, sort_order: 2, parent_id: 'lc-1', default_hourly_rate: null, is_active: false },
      ],
    },
  ],
}

async function mockApi(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill(json(locationTree)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), (route) => route.fulfill(json(laborCategories)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/audit-logs'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } })))
  await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: holidays })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(kpiReport)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill(json([{ id: 'entity-1', name: 'Demo GmbH', code: 'DEMO', isActive: true }])),
  )
}

const PAGES = [
  ['Werkstatt-KPIs', '/workshop/reports/kpis'],
  ['Einstellungen: Öffnungszeiten', '/settings/hours'],
  ['Einstellungen: Lagerorte', '/settings/locations'],
  ['Einstellungen: Arbeit', '/settings/labor'],
  ['Einstellungen: Audit-Logs', '/settings/audit-logs'],
  ['Reifenlager', '/workshop/tyre-storage'],
] as const

test.describe('Page content on a phone (AUT-752)', () => {
  for (const width of PHONE_WIDTHS) {
    for (const [name, path] of PAGES) {
      test(`${name} fits at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        await mockApi(page)
        await new AutoCorePage(page, '').navigate(path)
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        await page.waitForLoadState('networkidle')

        await expectNoPageScroll(page)
        await testInfo.attach(`${name}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      })
    }
  }

  for (const width of PHONE_WIDTHS) {
    test(`Werkstatt-KPIs tables scroll inside their card at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await mockApi(page)
      await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
      await expect(page.getByText('BRK-0001')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Am Lager seit' })).toBeVisible()
      await expect(page.getByRole('row', { name: /BRK-0001/ })).toContainText('15.01.2026')
      const slowMoverRow = page.getByRole('row', { name: /BRK-0001/ })
      const receiptCell = slowMoverRow.getByRole('cell', { name: '15.01.2026' })
      await receiptCell.scrollIntoViewIfNeeded()
      await expect(receiptCell).toBeInViewport()
      await testInfo.attach(`workshop-kpi-slow-movers-stocked-since-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      const issueCell = slowMoverRow.getByRole('cell', { name: '212' })
      await issueCell.scrollIntoViewIfNeeded()
      await expect(issueCell).toBeInViewport()
      await testInfo.attach(`workshop-kpi-slow-movers-last-issue-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      // AUT-1977: the labor table gives way to mechanic cards on narrow screens, so only visible tables are checked.
      await expect(page.getByTestId('kpi-mechanic-cards')).toBeVisible()
      const tables = await page.locator('main table:visible').all()
      expect(tables.length, 'the parts table stays visible').toBeGreaterThan(0)
      for (const table of tables) {
        // ui/table wraps every table in its own focusable scroll region.
        const scroller = table.locator('xpath=ancestor::*[@role="region"][1]')
        const box = await scroller.evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }))
        // Wide tables keep their natural width and scroll inside the card; the page itself does not move.
        expect(box.scroll, 'table scrolls inside its container').toBeGreaterThan(box.client)
      }
      // Article names stay on one line instead of wrapping to five.
      const row = page.getByRole('row', { name: /BRK-0001/ })
      expect((await row.boundingBox())!.height).toBeLessThan(60)
      // The time zone is not shown HTML-escaped.
      await expect(page.getByText(/Zeitzone: Europe\/Vienna/)).toBeVisible()
      const content = page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::div[contains(@class,"space-y-6")][1]')
      expect(await controlsShorterThan44(content), 'controls under 44px').toEqual([])
      await expectNoPageScroll(page)
    })
  }

  test('WHEN settings locations are opened at 375px with a long name THEN it wraps on word boundaries', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/settings/locations')
    const name = page.locator('span', { hasText: /^QA Bin MAIN 01 \(AUT-861 transfer test\)$/ })
    await expect(name).toBeVisible()
    const metrics = await name.evaluate((node) => {
      const text = node.textContent ?? ''
      const textNode = [...node.childNodes].find((child) => child.nodeType === Node.TEXT_NODE)
      const broken: string[] = []
      if (textNode) {
        for (const match of text.matchAll(/\S+/g)) {
          const range = document.createRange()
          const start = match.index ?? 0
          range.setStart(textNode, start)
          range.setEnd(textNode, start + match[0].length)
          if (range.getClientRects().length > 1) broken.push(match[0])
        }
      }
      return {
        broken,
        width: node.getBoundingClientRect().width,
        overflowWrap: getComputedStyle(node).overflowWrap,
        clipped: node.scrollWidth - node.clientWidth,
      }
    })
    expect(metrics.broken, 'name splits a word').toEqual([])
    expect(metrics.clipped, 'name clipped').toBeLessThanOrEqual(0)
    expect(metrics.width, 'name column').toBeGreaterThanOrEqual(160)
    expect(metrics.overflowWrap).toBe('normal')
    await expectNoPageScroll(page)
    await testInfo.attach('aut-953-locations-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // Content QA found cut off or squeezed on a phone (release-1 comment): names stay readable, filters fit their card.
  test('Lagerorte: names and code badges are not squeezed or wrapped at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/settings/locations')
    const badge = page.getByText('A-01-12-W-N3', { exact: true })
    await expect(badge).toBeVisible()
    expect((await badge.boundingBox())!.height, 'code badge on one line').toBeLessThan(26)
    const name = page.locator('span', { hasText: /^Fach 12 Winterreifen Kundenlager Halle Nord$/ })
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth), 'name clipped').toBeLessThanOrEqual(0)
    await expectNoPageScroll(page)
  })

  test('Arbeit: category names are not cut off at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/settings/labor')
    for (const name of ['Radaufhängung und Stoßdämpfer vorne', 'Suspension Spezialwerkzeug']) {
      const label = page.getByRole('button', { name, exact: true })
      await expect(label).toBeVisible()
      expect(await label.evaluate((node) => getComputedStyle(node).textOverflow), `${name} is ellipsized`).not.toBe('ellipsis')
      expect(await label.evaluate((node) => node.scrollWidth - node.clientWidth), `${name} clipped`).toBeLessThanOrEqual(0)
      // Readable: the name has room for words, not letters (the rate and status wrap below it).
      const box = (await label.boundingBox())!
      expect(box.width, `${name} width`).toBeGreaterThanOrEqual(150)
      expect(box.height, `${name} lines`).toBeLessThan(70)
    }
    await expectNoPageScroll(page)
  })

  test('Audit-Logs: the filters fit their card at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/settings/audit-logs')
    const entityType = page.getByLabel('Nach Objekttyp filtern')
    await expect(entityType).toBeVisible()
    expect(await controlsOutsideTheirCard(page.locator('main'))).toEqual([])
    expect((await entityType.boundingBox())!.width, 'filter is full width').toBeGreaterThan(250)
    expect(await controlsShorterThan44(entityType.locator('xpath=..')), 'filters under 44px').toEqual([])
    await expectNoPageScroll(page)
  })

  test('Reifenlager: the filters take two columns, not two screens, at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/tyre-storage')
    await page.getByTestId('tyre-filters-toggle').click()
    const season = page.locator('label', { hasText: /^Saison$/ })
    const status = page.locator('label', { hasText: /^Status$/ })
    await expect(season).toBeVisible()
    expect((await season.boundingBox())!.y, 'season and status share a row').toBe((await status.boundingBox())!.y)
    const lastFilter = page.locator('label', { hasText: /^Fällig bis$/ })
    expect((await lastFilter.boundingBox())!.y, 'all filters within the first screen').toBeLessThan(812)
    await expectNoPageScroll(page)
  })

  // AUT-659 scenario 5: the KPI report (ui/table and PageHeader migration) keeps the phone layout.
  test('WHEN the workshop KPI report opens at 375px THEN there is no horizontal scroll and targets are at least 44px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await expect(page.getByText('BRK-0001')).toBeVisible()

    // The page content only: the sidebar toggle belongs to the app shell.
    const content = page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::*[contains(@class,"space-y-6")][1]')
    expect(await controlsShorterThan44(content)).toEqual([])
    await expectNoPageScroll(page)
  })

  // AUT-659 scenario 5: the settings page (PageHeader and skeleton migration) keeps the phone layout.
  test('WHEN the settings page opens at 375px THEN there is no horizontal scroll and targets are at least 44px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/settings/hours')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await page.waitForLoadState('networkidle')

    expect(await controlsShorterThan44(page.getByRole('heading', { level: 1 }).first().locator('xpath=ancestor::header[1]'))).toEqual([])
    await expect(page.getByTestId('settings-tab-strip')).toHaveCount(0)
    await expect(page.getByTestId('settings-section-select')).toHaveCount(0)
    await expectNoPageScroll(page)
  })

  test('Werkstatt-KPIs do not widen the page on a laptop (1440px)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await expect(page.getByText('BRK-0001')).toBeVisible()
    await expectNoPageScroll(page)
  })

  test('Werkstatt-KPIs: a table wider than the page scrolls inside its card and never widens the page', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApi(page)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await expect(page.getByText('BRK-0001')).toBeVisible()
    // A longer period text or a wider font (the dd.MM.yyyy period cannot break) must not push the page wider.
    await page.addStyleTag({ content: 'table td:nth-child(2) { min-width: 900px }' })
    await expectNoPageScroll(page)
  })

  // AUT-907 / AUT-1051: settings overview and subpages must never widen the page at desktop or 375px.
  test.describe('Settings page (AUT-907)', () => {
    // Registered after AutoCorePage.navigate's session stub (last-registered route wins) to get the admin-only tabs.
    async function openSettingsAsAdmin(page: Page, pathSuffix: string) {
      await new AutoCorePage(page, '').navigate(`/settings${pathSuffix}`)
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
        route.fulfill(
          json({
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
            effectiveCapabilities: null,
          }),
        ),
      )
      await page.reload()
      await page.waitForLoadState('networkidle')
    }

    test('settings at 1400px has no horizontal page scroll', async ({ page }) => {
      await page.setViewportSize({ width: 1400, height: 900 })
      await mockApi(page)
      await openSettingsAsAdmin(page, '/data-import')
      await expectNoPageScroll(page)
    })

    test('settings at 1024px has no horizontal page scroll and all tiles stay reachable', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 900 })
      await mockApi(page)
      await openSettingsAsAdmin(page, '')
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)

      await expect(page.getByTestId('settings-tab-strip')).toHaveCount(0)
      await expect(page.locator('a[href="/settings/data-import"]')).toBeVisible()
    })

    test('settings at 375px has no horizontal page scroll and the active section is visible', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await mockApi(page)
      await openSettingsAsAdmin(page, '/data-import')
      await expectNoPageScroll(page)

      await expect(page.getByRole('heading', { level: 1, name: 'Datenimport' })).toBeVisible()
      await expect(page.getByTestId('settings-section-select')).toHaveCount(0)
    })

    test('WHEN Settings → Rechtsträger is opened at 375 and 390 THEN Deaktivieren and the accounting link are visible without page overflow', async ({ page }, testInfo) => {
      const entity = createMockLegalEntity({ id: 'le-1110', name: 'Autohaus Beispiel GmbH', is_active: true })
      const profile = createMockAccountingProfile({
        legal_entity_id: entity.id,
        required_source_categories: [
          { key: 'LABOR', label: 'Arbeitsleistung', taxMode: 'STANDARD', taxRate: '20', suggestedRevenueAccount: '4000' },
        ],
      })
      await mockApi(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([entity])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) => route.fulfill(json(profile)))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), (route) =>
        route.fulfill(
          json({
            revision: 1,
            activeRevision: 1,
            activeTheme: {
              schemaVersion: 1,
              presetId: 'standard-v1',
              logoAssetId: null,
              primaryColor: '#111827',
              secondaryColor: '#E5E7EB',
              fontId: 'acp-sans-v1',
              headerBand: 'none',
              footerBand: 'none',
              headerText: '',
              footerText: '',
            },
            draftTheme: null,
            confirmedAt: null,
            confirmedByUserId: null,
            capabilities: {
              extractionAvailable: false,
              theme: { decorativeTextMaxCodePoints: 120 },
              uploads: {
                logo: { maxBytes: 2097152, mimeTypes: ['image/png'], accept: 'image/png', requirementLabel: 'PNG' },
                source: { maxBytes: 10485760, mimeTypes: ['application/pdf'], accept: 'application/pdf', requirementLabel: 'PDF' },
              },
            },
            draftSourceAssetId: null,
            draftSourceAsset: null,
          }),
        ),
      )

      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 812 })
        await openSettingsAsAdmin(page, '/legal-entities')

        const bottomNav = page.locator('nav[aria-label]').last()
        const navBox = (await bottomNav.isVisible()) ? (await bottomNav.boundingBox()) : null

        const deactivateBtn = page.getByRole('button', { name: deSettings.legalEntities.table.deactivate }).first()
        await expect(deactivateBtn).toBeVisible()
        await expect(page.getByText(deSettings.legalEntities.table.readiness, { exact: true }).first()).toBeVisible()
        await deactivateBtn.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
        await expect(deactivateBtn).toBeInViewport()
        const btnBox = (await deactivateBtn.boundingBox())!
        expect(btnBox.x + btnBox.width, `Deaktivieren extends past ${width}px`).toBeLessThanOrEqual(width)
        if (navBox) {
          expect(btnBox.y + btnBox.height, `Deaktivieren is covered by bottom nav at ${width}px`).toBeLessThanOrEqual(navBox.y)
        }
        await expectNoPageScroll(page)
        await testInfo.attach(`settings-legal-entities-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await page.goto(`/settings/legal-entities/${entity.id}/accounting`)
        const accountingLink = page.getByRole('link', { name: deSettings.legalEntities.detail.accounting.open })
        await expect(accountingLink).toBeVisible()
        await accountingLink.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
        await expect(accountingLink).toBeInViewport()
        const linkBox = (await accountingLink.boundingBox())!
        expect(linkBox.x + linkBox.width, `Buchhaltungslink extends past ${width}px`).toBeLessThanOrEqual(width)
        expect(linkBox.height, `Buchhaltungslink below 44px at ${width}px`).toBeGreaterThanOrEqual(44)
        if (navBox) {
          expect(linkBox.y + linkBox.height, `Buchhaltungslink is covered by bottom nav at ${width}px`).toBeLessThanOrEqual(navBox.y)
        }
        await expectNoPageScroll(page)
        await testInfo.attach(`settings-legal-entities-accounting-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`/settings/legal-entities/${entity.id}/invoice-data`)
      const deactivateDesktop = page.getByRole('button', { name: deSettings.legalEntities.table.deactivate }).first()
      await expect(deactivateDesktop).toBeVisible()
      await deactivateDesktop.scrollIntoViewIfNeeded()
      await expect(deactivateDesktop).toBeInViewport()
      await expectNoPageScroll(page)
      await testInfo.attach('settings-legal-entities-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN Settings → Standorte is opened at 375 and 390 THEN Entfernen is reachable via an obvious inner scroll without page overflow', async ({ page }, testInfo) => {
      const siteRecord = {
        id: 'site-1110',
        code: 'WIE',
        name: 'Wien',
        is_active: true,
        legal_entity: { name: 'Demo GmbH' },
        _count: { memberships: 1 },
      }
      const member = {
        id: 'mem-1110',
        tenant_id: 'tenant-1',
        user_id: 'user-1',
        site_id: siteRecord.id,
        is_active: true,
        user: { id: 'user-1', email: 'admin@example.invalid', firstName: 'Max', lastName: 'Mustermann' },
        tenantMember: { role: 'ADMIN', is_active: true },
      }
      await mockApi(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([siteRecord])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sites/${siteRecord.id}/memberships`), (route) => route.fulfill(json([member])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
      )

      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 812 })
        await openSettingsAsAdmin(page, '/sites')

        const removeBtn = page.getByRole('button', { name: deSettings.sites.memberships.remove }).first()
        await expect(removeBtn).toBeAttached()
        const region = removeBtn.locator('xpath=ancestor::*[@role="region"][1]')
        const fadeRight = region.locator('xpath=..').getByTestId('table-scroll-fade-right')
        const overflows = await region.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
        if (overflows) {
          await expect(fadeRight, `members table overflows without scroll cue at ${width}px`).toBeVisible()
        }
        await removeBtn.scrollIntoViewIfNeeded()
        await expect(removeBtn).toBeVisible()
        const box = (await removeBtn.boundingBox())!
        expect(box.x + box.width, `Entfernen clipped past ${width}px after scroll`).toBeLessThanOrEqual(width)
        await expectNoPageScroll(page)

        await testInfo.attach(`settings-sites-members-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }

      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(page.getByRole('button', { name: deSettings.sites.memberships.remove }).first()).toBeInViewport()
      await expectNoPageScroll(page)
      await testInfo.attach('settings-sites-members-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN Settings → Marken is opened at 375 and 390 THEN row icon actions are visible without page overflow', async ({ page }, testInfo) => {
      const brand = createMockBrand({ id: 1, name: 'Testmarke', isVehicleMake: true, isPartManufacturer: true })
      await mockApi(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
        route.fulfill(json({ data: [brand], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )

      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 812 })
        await openSettingsAsAdmin(page, '/brands')

        for (const label of [
          deSettings.brands.table.editAria.replace('{{name}}', brand.name),
          deSettings.brands.table.deleteAria.replace('{{name}}', brand.name),
        ]) {
          const btn = page.getByRole('button', { name: label })
          await expect(btn).toBeVisible()
          const box = (await btn.boundingBox())!
          expect(box.x + box.width, `${label} extends past ${width}px`).toBeLessThanOrEqual(width)
        }
        await expectNoPageScroll(page)
        await testInfo.attach(`settings-brands-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }

      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(page.getByRole('button', { name: deSettings.brands.table.editAria.replace('{{name}}', brand.name) })).toBeInViewport()
      await expectNoPageScroll(page)
      await testInfo.attach('settings-brands-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN Settings → Datenimport is opened at 375 and 390 THEN source actions are visible without page overflow', async ({ page }, testInfo) => {
      const source = {
        id: 'src-1110',
        key: 'dms_export_extended_source_key',
        label: 'DMS Export Quelle',
        is_default: false,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      }
      await mockApi(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
        route.fulfill(json({ data: [{ entity_type: 'CUSTOMER', wizard: true, required_fields: ['external_id'] }] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/imports/sources'), (route) =>
        route.fulfill(json({ data: [source] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/CUSTOMER'), (route) =>
        route.fulfill(json({ entity_type: 'CUSTOMER', fields: [{ key: 'external_id', label_de: 'Kunden-Nr', required: true }] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 20, pageCount: 1 } })),
      )

      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 812 })
        await openSettingsAsAdmin(page, '/data-import')

        const bottomNav = page.locator('nav[aria-label]').last()
        const navBox = (await bottomNav.isVisible()) ? (await bottomNav.boundingBox()) : null

        for (const label of [
          deSettings.dataImport.sources.setDefaultAria.replace('{{label}}', source.label),
          deSettings.dataImport.sources.deleteAria.replace('{{label}}', source.label),
        ]) {
          const btn = page.getByRole('button', { name: label })
          await expect(btn).toBeVisible()
          await btn.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
          await expect(btn).toBeInViewport()
          const box = (await btn.boundingBox())!
          expect(box.x + box.width, `${label} extends past ${width}px`).toBeLessThanOrEqual(width)
          if (navBox) {
            expect(box.y + box.height, `${label} is covered by bottom nav at ${width}px`).toBeLessThanOrEqual(navBox.y)
          }
        }
        await expectNoPageScroll(page)
        await testInfo.attach(`settings-data-import-sources-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }

      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(page.getByRole('button', { name: deSettings.dataImport.sources.deleteAria.replace('{{label}}', source.label) })).toBeInViewport()
      await expectNoPageScroll(page)
      await testInfo.attach('settings-data-import-sources-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
})
