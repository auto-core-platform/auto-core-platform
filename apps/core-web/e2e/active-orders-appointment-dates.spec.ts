import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories';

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

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

/** Console errors, page errors, failed requests and API responses >= 400 of the flow (502 = unmocked endpoint without backend in the preview server). */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && errors.push(message.text()))
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('requestfailed', (request) => request.url().includes('/api/') && errors.push(`${request.method()} ${request.url()}`))
  page.on('response', (response) => response.status() >= 400 && response.status() !== 502 && response.url().includes('/api/') && errors.push(`${response.status()} ${response.url()}`))
  return errors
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

test.describe('AUT-1118 Aktive Aufträge appointment dates', () => {
  test('WHEN a workshop order is scheduled THEN its vehicle row names creation and appointment date', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const panel = page.getByRole('tabpanel')
    const scheduledRow = panel.getByRole('row', { name: new RegExp(scheduledWorkshopOrder.order_number) })
    await expect(scheduledRow.getByText('01.12.2026')).toBeVisible()
    await expect(scheduledRow.getByText('30.11.2026')).toBeVisible()
    // AUT-3637: both dates are named, so creation and appointment cannot be mixed up.
    await expect(panel.getByRole('columnheader', { name: deVehicles.detail.tables.createdAt })).toBeVisible()
    await expect(panel.getByRole('columnheader', { name: deVehicles.detail.tables.scheduledAt })).toBeVisible()

    await testInfo.attach('aut1118-vehicle-active-orders-scheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1762 order number is a real link: href, Tab focus and Enter open the order', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const panel = page.getByRole('tabpanel')
    const link = panel.locator('a[href^="/workshop/orders/"]', { hasText: scheduledWorkshopOrder.order_number })
    await expect(link).toHaveAttribute('href', `/workshop/orders/${scheduledWorkshopOrder.id}`)
    await expect(panel.locator('a[href="/sales-orders/so-1118"]')).toBeVisible()

    await link.focus()
    await expect(link).toBeFocused()
    await testInfo.attach('aut1762-vehicle-order-link-focused-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    expect(errors).toEqual([])
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${scheduledWorkshopOrder.id}$`))
    expect(errors.filter((e) => !e.includes('/api/workshop'))).toEqual([])
  })

  test('AUT-1762 Ctrl+click on the order number opens the order in a new tab', async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openVehicleDetail(page)

    const link = page.getByRole('tabpanel').locator('a[href^="/workshop/orders/"]', {
      hasText: scheduledWorkshopOrder.order_number,
    })
    const newTab = context.waitForEvent('page')
    await link.click({ modifiers: ['ControlOrMeta'] })
    const opened = await newTab
    expect(opened.url()).toContain(`/workshop/orders/${scheduledWorkshopOrder.id}`)
    expect(page.url()).toContain(`/vehicles/${vehicle.id}`)
  })

  test('AUT-1762 phone card list: order number is a link with a 44px target', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await openVehicleDetail(page)

    const link = page.getByRole('tabpanel').locator('a[href^="/workshop/orders/"]', {
      hasText: scheduledWorkshopOrder.order_number,
    })
    await expect(link).toHaveAttribute('href', `/workshop/orders/${scheduledWorkshopOrder.id}`)
    const box = await link.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(
      page.getByRole('tabpanel').locator('li', {
        has: page.locator('a[href^="/workshop/orders/"]', { hasText: scheduledWorkshopOrder.order_number }),
      }),
    ).toHaveCount(1)
    await expect(page.getByRole('tabpanel').getByRole('table')).toHaveCount(0)
    await link.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])

    await testInfo.attach('aut1762-vehicle-order-link-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
