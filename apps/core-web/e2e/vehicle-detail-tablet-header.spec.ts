import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-3633: on a tablet the vehicle name keeps a readable width and the header actions never cover it. */
const vehicle = {
  ...createMockVehicleListItem({
    id: 'veh-detail-tablet',
    year: 2021,
    make: 'Volkswagen',
    model: 'Golf 8 Variant',
    plate: 'W-3633QA',
    vin: 'WVWZZZCDZMW003633',
  }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openVehicle(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/workshop/resources', `/api/vehicles/${vehicle.id}/notices`, `/api/vehicles/${vehicle.id}/inspection-records`, `/api/tyre-sets/by-vehicle/${vehicle.id}`, `/api/tyre-sets/by-customer/${vehicle.customer.id}`]) {
    await mockJson(page, path, [])
  }
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

const VIEWPORTS = [
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 900, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
]

test.describe('Vehicle detail header on a tablet (AUT-3633)', () => {
  for (const { width, height } of VIEWPORTS) {
    for (const sidebar of ['open', 'closed'] as const) {
      test(`WHEN the vehicle opens at ${width}px with the sidebar ${sidebar} THEN the title has at most 2 lines and no action covers it`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await page.addInitScript((collapsed) => window.localStorage.setItem('acp:sidebar-collapsed', collapsed), String(sidebar === 'closed'))
        await page.setViewportSize({ width, height })
        await openVehicle(page)

        const title = page.getByRole('heading', { level: 1 })
        const actions = [
          page.getByRole('button', { name: deVehicles.detail.editVehicle }),
          page.getByRole('button', { name: deVehicles.detail.newEstimate }),
          page.getByRole('button', { name: 'Werkstattauftrag', exact: true }),
          page.getByRole('link', { name: 'Änderungsverlauf' }),
        ]
        // Polled so the sidebar transition has settled before the layout is judged.
        await expect(async () => {
          const lineHeight = await title.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight))
          const titleBox = (await title.boundingBox())!
          expect(titleBox.height).toBeLessThanOrEqual(lineHeight * 2 + 1)
          expect(titleBox.width).toBeGreaterThanOrEqual(200)
          for (const action of actions) {
            const box = (await action.boundingBox())!
            const covers =
              box.x < titleBox.x + titleBox.width && box.x + box.width > titleBox.x &&
              box.y < titleBox.y + titleBox.height && box.y + box.height > titleBox.y
            expect(covers).toBe(false)
            expect(box.x + box.width).toBeLessThanOrEqual(width)
          }
        }).toPass()
        await expectNoPageScroll(page)
        await testInfo.attach(`vehicle-header-sidebar-${sidebar}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }
  }
})
