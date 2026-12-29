import { test, expect } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockLaborCategory, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

// The responses mirror what the real catalog search returns on the German demo seed
// (`catalog.e2e-spec.ts` AUT-2466 proves the API side against the seeded database).
const order = createMockWorkshopOrder({
  id: 'wo-aut-2466-seed',
  order_number: 'WO-2026-2467',
  status: 'IN_PROGRESS',
  tasks: [{ id: 'TASK-2466', title: 'Bremsen prüfen', done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' }],
})

const seededLabor = [
  { id: 'op-brk-1', code: 'BRK-001', description: 'Bremsbeläge vorne wechseln', standardAw: 1, standardHours: 1, hourlyRate: 95, categoryName: 'Bremsen' },
  { id: 'op-brk-2', code: 'BRK-002', description: 'Bremsbeläge hinten wechseln', standardAw: 1, standardHours: 1, hourlyRate: 95, categoryName: 'Bremsen' },
  { id: 'op-eng-1', code: 'ENG-001', description: 'Ölwechsel inkl. Ölfilter', standardAw: 0.5, standardHours: 0.5, hourlyRate: 95, categoryName: 'Motor' },
]

for (const [term, expected, width] of [
  ['Brems', 'Bremsbeläge vorne wechseln', 375],
  ['Ölwechsel', 'Ölwechsel inkl. Ölfilter', 375],
  ['Brems', 'Bremsbeläge vorne wechseln', 1280],
] as const) {
  test(`WHEN the user searches "${term}" THEN the German labour operation is listed (${width}px)`, async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) => {
      const q = (new URL(route.request().url()).searchParams.get('q') ?? '').toLowerCase()
      const labor = seededLabor.filter((op) => `${op.code} ${op.description} ${op.categoryName}`.toLowerCase().includes(q))
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ labor, parts: [], meta: { laborCount: labor.length, partCount: 0, limit: 20 } }),
      })
    })
    await page.setViewportSize({ width, height: 812 })
    await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
    await new AutoCorePage(page, order.order_number).navigate(`/workshop/orders/${order.id}`)
    await page.getByText('Bremsen prüfen').first().click()

    await page.getByRole('combobox', { name: deWorkshop.taskLineEditor.searchPlaceholder }).fill(term)
    const hit = page.getByRole('option', { name: new RegExp(expected) })
    await expect(hit).toBeVisible()
    await hit.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(hit).toBeInViewport({ ratio: 1 })
    // Not covered by the sticky total bar or the bottom navigation.
    expect(await hit.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
    })).toBe(true)
    await testInfo.attach(`aut-2466-seed-search-${term.toLowerCase()}-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('WHEN the Arbeit settings page lists seeded categories THEN the names are German (375px and 1280px)', async ({ page }, testInfo) => {
  const names = ['Motor', 'Bremsen', 'Elektrik', 'Fahrwerk', 'Getriebe', 'Service']
  const categories = names.map((name, index) => createMockLaborCategory({ id: `cat-${index}`, name, sort_order: index + 1 }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(categories)) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/operations'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await new AutoCorePage(page, '').navigate('/settings/labor')
    for (const name of names) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    }
    await testInfo.attach(`aut-2466-seed-categories-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  }
})
