import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

const ORDER_ID = 'so-read-role'
const order = {
  ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-3', status: 'DRAFT', total_amount: '0.00' }),
  notes: 'Kundennotiz',
  items: [],
}

async function openAs(page: Page, role: 'ACCOUNTING' | 'ADMIN', path: string) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  await mockCursorList(page, { path: '/api/sales-orders', rows: [order] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) => route.fulfill({ json: order }))
  await page.goto(path)
}

const attach = async (page: Page, testInfo: TestInfo, name: string) =>
  testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })

test.describe('Sales orders read-only role (AUT-1615)', () => {
  test('WHEN ACCOUNTING opens the list THEN there is no new-order button', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openAs(page, 'ACCOUNTING', '/sales-orders')
    await expect(page.getByText('SO-2026-3').first()).toBeVisible()
    await expect(page.getByRole('link', { name: deSales.orders.list.newOrder })).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'sales-orders-accounting-list-no-new-de')
  })

  test('WHEN ACCOUNTING opens /sales-orders/new THEN the no-access state shows', async ({ page }, testInfo) => {
    await openAs(page, 'ACCOUNTING', '/sales-orders/new')
    await expect(page.getByRole('status')).toBeVisible()
    await attach(page, testInfo, 'sales-orders-accounting-new-no-access-de')
  })

  test('WHEN ACCOUNTING opens a draft order THEN no invoice button and notes are read-only', async ({ page }, testInfo) => {
    await openAs(page, 'ACCOUNTING', `/sales-orders/${ORDER_ID}`)
    await expect(page.getByText('Kundennotiz')).toBeVisible()
    await expect(page.getByRole('button', { name: deSales.orders.detail.createInvoice })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deSales.orders.detail.notesAria })).toHaveCount(0)
    await attach(page, testInfo, 'sales-orders-accounting-detail-read-only-de')
  })

  test('WHEN ADMIN opens list and detail THEN the actions stay', async ({ page }, testInfo) => {
    await openAs(page, 'ADMIN', '/sales-orders')
    await expect(page.getByRole('link', { name: deSales.orders.list.newOrder })).toBeVisible()
    await attach(page, testInfo, 'sales-orders-admin-list-new-de')
    await page.goto(`/sales-orders/${ORDER_ID}`)
    await expect(page.getByRole('button', { name: deSales.orders.detail.createInvoice })).toBeVisible()
    await attach(page, testInfo, 'sales-orders-admin-detail-invoice-de')
  })
})
