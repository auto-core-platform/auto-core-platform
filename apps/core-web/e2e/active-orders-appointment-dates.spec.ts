import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { DE_CUSTOMERS } from './helpers/de-customers'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-1118: Aktive Aufträge shows the appointment date for scheduled workshop orders.
 *
 * Closed fixture (never compared with "now"): WO-2026-0118 created 30.11.2026, scheduled
 * 01.12.2026 08:00 Vienna; WO-2026-0119 created 30.11.2026 without appointment;
 * SO-2026-0118 created 28.11.2026.
 */
const scheduledWorkshopOrder = {
  id: 'wo-1118-scheduled',
  order_number: 'WO-2026-0118',
  status: 'SCHEDULED',
  createdAt: '2026-11-30T09:00:00.000Z',
  scheduled_start_at: '2026-12-01T07:00:00.000Z',
  tasks: [{ line_items: [{ quantity: 2, unit_price: 90 }] }],
}

const unscheduledWorkshopOrder = {
  id: 'wo-1118-unscheduled',
  order_number: 'WO-2026-0119',
  status: 'IN_PROGRESS',
  createdAt: '2026-11-30T09:00:00.000Z',
  scheduled_start_at: null,
  tasks: [{ line_items: [{ quantity: 1, unit_price: 120 }] }],
}

const salesOrder = {
  id: 'so-1118',
  order_number: 'SO-2026-0118',
  status: 'CONFIRMED',
  total_amount: '2450.00',
  createdAt: '2026-11-28T10:00:00.000Z',
}

const vehicle = {
  ...createMockVehicleListItem({
    id: 'veh-1118',
    make: 'Skoda',
    model: 'Octavia',
    year: 2019,
    plate: 'W-1118QA',
  }),
  sales_orders: [salesOrder],
  workshop_orders: [scheduledWorkshopOrder, unscheduledWorkshopOrder],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

const CUSTOMER_ID = 'cust-1118'

const customerDetail = createMockCustomerDetailResponse({
  id: CUSTOMER_ID,
  first_name: 'Jane',
  last_name: 'Smith',
  sales_orders: [salesOrder],
  workshop_orders: [
    { ...scheduledWorkshopOrder, tasks: [{ lineItems: [{ quantity: 2, unitPrice: 90 }] }] },
    { ...unscheduledWorkshopOrder, tasks: [{ lineItems: [{ quantity: 1, unitPrice: 120 }] }] },
  ],
  workshop_orders_meta: { page: 1, pageSize: 10, totalCount: 2, pageCount: 1, hasMore: false },
})

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openVehicleDetail(page: Page) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

async function openCustomerActiveOrders(page: Page) {
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, [])
  await mockJson(page, `/api/customers/${CUSTOMER_ID}/activity`, {
    data: [],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  })
  await mockJson(page, `/api/customers/${CUSTOMER_ID}/notes`, { data: [] })
  await mockJson(page, `/api/customers/${CUSTOMER_ID}`, customerDetail)
  await page.goto(`/customers/${CUSTOMER_ID}`)
  await page.getByRole('tab', { name: DE_CUSTOMERS.detail.tabs.activeOrders }).click()
}

test.describe('AUT-1118 Aktive Aufträge appointment dates', () => {
  test('vehicle tab: scheduled workshop order row shows the appointment date 01.12.2026', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const panel = page.getByRole('tabpanel')
    const scheduledRow = panel.getByRole('button', { name: new RegExp(scheduledWorkshopOrder.order_number) })
    await expect(scheduledRow.getByText('01.12.2026')).toBeVisible()
    await expect(scheduledRow.getByText('30.11.2026')).toHaveCount(0)
    await expect(panel.getByRole('columnheader', { name: deVehicles.detail.tables.date })).toBeVisible()

    await testInfo.attach('aut1118-vehicle-active-orders-scheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('vehicle tab: unscheduled workshop order row shows the creation date 30.11.2026', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const panel = page.getByRole('tabpanel')
    const unscheduledRow = panel.getByRole('button', { name: new RegExp(unscheduledWorkshopOrder.order_number) })
    await expect(unscheduledRow.getByText('30.11.2026')).toBeVisible()

    await testInfo.attach('aut1118-vehicle-active-orders-unscheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('customer tab: scheduled workshop order row shows the appointment date 01.12.2026', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openCustomerActiveOrders(page)

    const panel = page.getByRole('tabpanel')
    const scheduledRow = panel.getByRole('button', { name: new RegExp(scheduledWorkshopOrder.order_number) })
    await expect(scheduledRow.getByText('01.12.2026')).toBeVisible()
    await expect(scheduledRow.getByText('30.11.2026')).toHaveCount(0)
    await expect(panel.getByRole('columnheader', { name: DE_CUSTOMERS.detail.tables.date })).toBeVisible()

    await testInfo.attach('aut1118-customer-active-orders-scheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('vehicle tab at 375px: active-orders card subtitle is "Werkstatt · 01.12.2026"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await openVehicleDetail(page)

    const card = page.getByRole('button', { name: new RegExp(scheduledWorkshopOrder.order_number) })
    await expect(card).toBeVisible()
    const subtitle = card.getByText(`${deVehicles.detail.orderTypes.service} · 01.12.2026`)
    await expect(subtitle).toBeVisible()
    await expectNoPageScroll(page)

    await card.evaluate((element) => {
      const header = document.querySelector('#main-content > header')
      const nav = document.querySelector('[data-phone-nav]')
      const topLimit = (header ? header.getBoundingClientRect().bottom : 0) + 8
      const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight
      const bottomLimit = navTop > 0 && navTop < window.innerHeight ? navTop : window.innerHeight
      const rect = element.getBoundingClientRect()
      if (rect.bottom > bottomLimit - 8 || rect.top < topLimit) {
        window.scrollBy({ top: rect.top - topLimit })
      }
    })
    const subtitleInView = await subtitle.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom <= window.innerHeight
    })
    expect(subtitleInView, 'subtitle must be inside the viewport for the screenshot').toBe(true)

    await testInfo.attach('aut1118-vehicle-active-orders-card-de-375', {
      body: await card.screenshot(),
      contentType: 'image/png',
    })
  })

  test('vehicle tab: sales order row keeps the creation date 28.11.2026', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const panel = page.getByRole('tabpanel')
    const salesRow = panel.getByRole('button', { name: new RegExp(salesOrder.order_number) })
    await expect(salesRow.getByText('28.11.2026')).toBeVisible()

    await testInfo.attach('aut1118-vehicle-active-orders-sales-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
