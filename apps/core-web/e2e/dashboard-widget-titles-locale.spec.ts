import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockVehicleListItem } from './utils/mock-factories'

import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

// AUT-2454: content-based titles; the chart type never shows in a title.
const DE_TITLES = {
  list: 'Zuletzt angelegte Fahrzeuge',
  total: 'Fahrzeuge gesamt',
  donut: 'Fahrzeuge nach Marke',
}
const OLD_CHART_TYPE_TITLES = ['Fahrzeuge Donut-Diagramm', 'Fahrzeuge Gesamt', 'Fahrzeuge Liste'] as const

const LEGACY_ENGLISH_NAMES = ['Vehicles List', 'Vehicles Total', 'Vehicles Donut'] as const

type LegacyWidgetSeed = {
  id: string
  name: string
  displayType: 'list' | 'metric' | 'donut'
  groupByField?: string
  metricCalculation?: 'count'
}

const LEGACY_VEHICLE_WIDGETS: LegacyWidgetSeed[] = [
  { id: 'veh-list', name: 'Vehicles List', displayType: 'list' },
  { id: 'veh-total', name: 'Vehicles Total', displayType: 'metric', metricCalculation: 'count' },
  { id: 'veh-donut', name: 'Vehicles Donut', displayType: 'donut', groupByField: 'make' },
]

async function seedLegacyVehicleWidgets(page: Page, widgets: LegacyWidgetSeed[] = LEGACY_VEHICLE_WIDGETS) {
  const payload = widgets.map((widget) => ({
    id: widget.id,
    name: widget.name,
    sourceKey: 'vehicles',
    sourceLabel: 'Vehicles',
    href: '/vehicles',
    displayType: widget.displayType,
    groupByField: widget.groupByField,
    metricCalculation: widget.metricCalculation,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: payload }) }),
  )
}

async function mockVehiclesApi(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        createMockListResponse([
          createMockVehicleListItem({ id: 'v1', make: 'BMW', model: 'X1', plate: 'W-1001' }),
          createMockVehicleListItem({ id: 'v2', make: 'Audi', model: 'A4', plate: 'W-1002' }),
        ]),
      ),
    })
  })
}

async function openDashboard(page: Page) {
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
}

async function expectGermanVehicleWidgetTitles(page: Page) {
  await expect(page.getByText(DE_TITLES.list, { exact: true })).toBeVisible()
  await expect(page.getByText(DE_TITLES.total, { exact: true })).toBeVisible()
  await expect(page.getByText(DE_TITLES.donut, { exact: true })).toBeVisible()
  for (const legacy of [...LEGACY_ENGLISH_NAMES, ...OLD_CHART_TYPE_TITLES]) {
    await expect(page.getByText(legacy, { exact: true })).not.toBeVisible()
  }
}

test.describe('AUT-970 dashboard widget titles follow locale', () => {
  test.beforeEach(async ({ page }) => {
    await mockScopeContextHandshake(page)
    await seedLegacyVehicleWidgets(page)
    await mockVehiclesApi(page)
  })

  for (const width of [375, 1280]) {
    test(`AUT-2449: WHEN the DE dashboard shows Fahrzeuge Gesamt THEN no English VEHICLES label shows (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      const total = page.getByText(DE_TITLES.total, { exact: true })
      await expect(total).toBeVisible()
      await expect(page.getByText(/^vehicles$/i)).toHaveCount(0)
      await total.scrollIntoViewIfNeeded()
      await testInfo.attach(`dashboard-vehicles-total-german-label-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('keeps German titles after hard reload and a later visit', async ({ page }) => {
    await openDashboard(page)
    await expectGermanVehicleWidgetTitles(page)

    await page.reload({ waitUntil: 'networkidle' })
    await expectGermanVehicleWidgetTitles(page)

    await page.goto('/inventory')
    await page.waitForLoadState('networkidle')
    await openDashboard(page)
    await expectGermanVehicleWidgetTitles(page)
  })

  for (const width of [375, 1280]) {
    test(`AUT-2454: WHEN the dashboard shows the vehicle widgets THEN titles name the content and the list links to /vehicles (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      const grid = page.locator('.dashboard-widgets-grid')
      await expect(grid.getByText(DE_TITLES.donut, { exact: true })).toBeVisible()
      await expect(grid.getByText(DE_TITLES.total, { exact: true })).toBeVisible()
      const listTitle = grid.getByText(DE_TITLES.list, { exact: true })
      await expect(listTitle).toBeVisible()
      await listTitle.scrollIntoViewIfNeeded()
      await testInfo.attach(`dashboard-vehicle-widget-titles-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const openAll = grid.getByTestId('widget-list-open-all')
      await expect(openAll).toHaveText('Alle anzeigen')
      expect((await openAll.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await openAll.click()
      await expect(page).toHaveURL(/\/vehicles$/)
      await expect(page.getByRole('heading', { name: 'Fahrzeuge', exact: true })).toBeVisible()
      await expect(page.getByText('W-1001').first()).toBeVisible()
      await expect(page.getByText('Zugriffsbereich konnte nicht geladen werden')).toHaveCount(0)
      await testInfo.attach(`dashboard-vehicle-list-widget-link-opened-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('AUT-2454: WHEN the user renamed a vehicle widget THEN the custom title is never replaced by the new default', async ({ page }, testInfo) => {
    await seedLegacyVehicleWidgets(page, [
      { id: 'veh-custom', name: 'Meine Marken', displayType: 'donut', groupByField: 'make' },
      { id: 'veh-custom-list', name: 'Fahrzeuge Liste Wien', displayType: 'list' },
    ])
    await page.setViewportSize({ width: 375, height: 900 })
    await openDashboard(page)
    await expect(page.getByText('Meine Marken', { exact: true })).toBeVisible()
    await expect(page.getByText('Fahrzeuge Liste Wien', { exact: true })).toBeVisible()
    await expect(page.getByText(DE_TITLES.donut, { exact: true })).toHaveCount(0)
    await expect(page.getByText(DE_TITLES.list, { exact: true })).toHaveCount(0)
    await page.getByText('Meine Marken', { exact: true }).scrollIntoViewIfNeeded()
    await testInfo.attach('dashboard-vehicle-widget-custom-title-kept-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2454: WHEN the widget picker opens THEN it never lists the old chart-type titles', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDashboard(page)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: new RegExp(workshopDe.dashboard.addWidget) }).click()
    const dialog = page.getByRole('dialog', { name: workshopDe.dashboard.pickSourceTitle })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Fahrzeuge', exact: true })).toBeVisible()
    for (const old of [...OLD_CHART_TYPE_TITLES, 'Donut-Diagramm']) {
      await expect(dialog.getByText(old)).toHaveCount(0)
    }
    await testInfo.attach('dashboard-widget-picker-no-chart-type-titles-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
