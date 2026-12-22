import { expect, test } from '@playwright/test'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'

/**
 * AUT-3659: after the planned order is cancelled, the open actions list shows the recall as open again,
 * without a reload, and offers it for the next order. The server side is proven by
 * `apps/core-api/test/aut3659-cancelled-order-notices.e2e-spec.ts`.
 */
test.use({ viewport: { width: 375, height: 844 } })

const ORDER_ID = 'order-aut3659'
const ORDER_NUMBER = 'WO-2026-0072'
const NEXT_ORDER = { id: 'order-aut3659-next', order_number: 'WO-2026-0080', status: 'SCHEDULED' }
const recall = {
  id: 'notice-recall',
  vehicle_id: 'veh-aut3659',
  type: 'RECALL',
  title: 'Synthetic brake recall',
  body: null,
  status: 'OPEN',
  due_date: null,
  due_mileage: null,
  external_ref: 'SYN-RC-1',
  source: 'LEGACY_IMPORT',
  resolved_at: null,
  createdAt: '2020-01-01T00:00:00.000Z',
  updatedAt: '2020-01-01T00:00:00.000Z',
  vehicle: { id: 'veh-aut3659', make: 'Skoda', model: 'Octavia', plate: 'W-3659UA', vin: null },
}

test('375px: cancelling the planned order puts the recall back to open and it can be planned again', async ({
  page,
}, testInfo) => {
  const errors = trackErrors(page)
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: ORDER_NUMBER, status: 'INTAKE', tasks: [] })
  await ensureDefaultScopeContextHandshake(page)

  let plannedOn: { id: string; order_number: string } | null = { id: ORDER_ID, order_number: ORDER_NUMBER }
  let current = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE', tasks: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ json: current }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), (route) => {
    plannedOn = null
    current = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'CANCELLED', tasks: [] })
    return route.fulfill({ json: current })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open/makes'), (route) =>
    route.fulfill({ json: { data: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
    route.fulfill({
      json: {
        data: [
          {
            ...recall,
            workshop_order_id: plannedOn?.id ?? null,
            workshop_order_number: plannedOn?.order_number ?? null,
            open_order: plannedOn?.id === ORDER_ID ? { ...plannedOn, status: 'INTAKE' } : NEXT_ORDER,
          },
        ],
        total: 1,
        page: 1,
        limit: 25,
        actions: [],
        actions_total: 0,
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${NEXT_ORDER.id}/notice-tasks`), (route) => {
    plannedOn = NEXT_ORDER
    return route.fulfill({ status: 201, json: { id: 'task-new' } })
  })

  await page.goto('/vehicles/open-campaigns')
  const list = page.getByTestId('open-campaigns-list')
  const addToOrder = list.getByRole('button', { name: deVehicles.openCampaigns.addToOrder })
  await expect(addToOrder).toHaveCount(0)
  await list.getByRole('link', { name: `Geplant: Auftrag ${ORDER_NUMBER}` }).click()

  await page.getByTestId('order-status-trigger').click()
  await page.getByTestId('order-status-item-workOrder.cancel').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()
  await expect(page.locator('header').filter({ hasText: ORDER_NUMBER })).toContainText('Storniert')

  // Back inside the app, so the cached list must have been invalidated by the cancel.
  await page.goBack()
  await expect(addToOrder).toBeVisible()
  await expect(list.getByRole('link', { name: `Geplant: Auftrag ${ORDER_NUMBER}` })).toHaveCount(0)
  await testInfo.attach('open-campaigns-after-cancel-open-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await addToOrder.click()
  await expect(list.getByRole('link', { name: `Geplant: Auftrag ${NEXT_ORDER.order_number}` })).toBeVisible()
  await testInfo.attach('open-campaigns-after-cancel-replanned-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(errors).toEqual([])
})
