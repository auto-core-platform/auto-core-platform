import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockWorkshopOrder } from './mock-factories'
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake'
import { mockWorkshopOrderDetail } from './workshop-order-page-mocks'

const ORDER_ID = 'order-aut3659'
export const ORDER_NUMBER = 'WO-2026-0072'
export const TASK = { id: 'task-recall', title: 'Recall SYN-RC-1', done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' }
export const NEXT_ORDER = { id: 'order-aut3659-next', order_number: 'WO-2026-0080', status: 'SCHEDULED' }
export const recall = {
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

/** Order page and open actions list over one state: the order the recall is planned on. */
export async function mockPlannedRecall(page: Page) {
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: ORDER_NUMBER, status: 'INTAKE', tasks: [TASK] })
  await ensureDefaultScopeContextHandshake(page)

  const order = (status: string, tasks: unknown[]) =>
    createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status, tasks })
  let current = order('INTAKE', [TASK])
  let plannedOn: { id: string; order_number: string } | null = { id: ORDER_ID, order_number: ORDER_NUMBER }
  const release = (next: typeof current) => {
    plannedOn = null
    current = next
    return { json: current }
  }

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ json: current }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), (route) =>
    route.fulfill(release(order('CANCELLED', [TASK]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/${TASK.id}`), (route) =>
    route.fulfill(release(order('INTAKE', []))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open/makes'), (route) =>
    route.fulfill({ json: { data: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
    const state = new URL(route.request().url()).searchParams.get('state')
    const listed = state === null || state === (plannedOn ? 'PLANNED' : 'OPEN')
    const openOrder = current.status === 'CANCELLED' ? NEXT_ORDER : { id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE' }
    const row = {
      ...recall,
      workshop_order_id: plannedOn?.id ?? null,
      workshop_order_number: plannedOn?.order_number ?? null,
      open_order: plannedOn?.id === NEXT_ORDER.id ? NEXT_ORDER : openOrder,
    }
    const action = {
      external_ref: recall.external_ref,
      type: recall.type,
      title: recall.title,
      due_date: null,
      total: 1,
      open: plannedOn ? 0 : 1,
      planned: plannedOn ? 1 : 0,
      done: 0,
      dismissed: 0,
    }
    return route.fulfill({
      json: { data: listed ? [row] : [], total: listed ? 1 : 0, page: 1, limit: 25, actions: [action], actions_total: 1 },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${NEXT_ORDER.id}/notice-tasks`), (route) => {
    plannedOn = NEXT_ORDER
    return route.fulfill({ status: 201, json: { id: 'task-new' } })
  })
}
