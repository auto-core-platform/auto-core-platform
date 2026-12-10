import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import enAgent from '../../../locales/en/agent.json' with { type: 'json' }
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-1246: the all-status history is searchable and filterable by status; the values live in the URL. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const ORDER_ID = '6fd17060-0000-4000-8000-0000000000a1'
const OTHER_ORDER_ID = '6fd17060-0000-4000-8000-0000000000a2'

const proposal = (id: string, status: string, orderId: string, orderNumber: string, reason: string | null = null) => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-1111-1111-1111-111111111111`,
  action_type: 'workshop_order.add_line',
  tier: 'PROPOSE',
  status,
  payload_json: { agent_id: 'workshop-agent', workshop_order_id: orderId, description: `Bremsbelag ${orderNumber}` },
  effective_summary: { target_type: 'WorkshopOrder', target_id: orderId, amount_eur: 100 },
  workshop_order_summary: {
    id: orderId,
    order_number: orderNumber,
    customer_id: null,
    customer_name: 'Max Mustermann',
    vehicle_id: null,
    vehicle_registration: 'W-12345AB',
    vehicle_description: '2018 VW Golf VII',
  },
  preview_json: null,
  decided_by: status === 'PENDING' ? null : 'user-1',
  decided_by_name: status === 'PENDING' ? null : 'Werkstattleiter',
  decided_by_email: null,
  decided_at: status === 'PENDING' ? null : '2026-10-05T12:00:00.000Z',
  reason,
  expires_at: '2026-10-11T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
})

const ALL = [
  proposal('hist-approved', 'EXECUTED', ORDER_ID, 'WO-2026-0001'),
  proposal('hist-rejected', 'REJECTED', OTHER_ORDER_ID, 'WO-2026-0002', 'Kunde lehnt ab'),
  proposal('hist-expired', 'EXPIRED', OTHER_ORDER_ID, 'WO-2026-0002'),
]

/** Console errors, page errors and failed API responses seen during a test. */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

/** Mock that filters like the server does and records every request URL. */
async function open(page: Page, url: string, header: string, requests: string[] = [], failList = false) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: [], next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const requestUrl = new URL(route.request().url())
    requests.push(requestUrl.search)
    if (failList) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    const q = (requestUrl.searchParams.get('q') ?? '').toLowerCase()
    const status = requestUrl.searchParams.get('status')
    const data = ALL.filter(
      (item) =>
        (!status || item.status === status || (status === 'APPROVED' && item.status === 'EXECUTED')) &&
        (!q || q.split(/\s+/).every((term) => [item.workshop_order_summary.order_number, item.workshop_order_summary.customer_name, item.reason ?? ''].join(' ').toLowerCase().includes(term))),
    )
    return route.fulfill(json({ data }))
  })
  await new AutoCorePage(page, header).navigate(url)
}

for (const [label, width] of [['375', 375], ['1280', 1280]] as const) {
  test(`search for the order number shows only that order's proposals (de, ${label})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    const requests: string[] = []
    await open(page, '/agent/supervision?view=all', DE_AGENT.header.title, requests)
    await expect(page.getByTestId('proposal-card-hist-approved')).toBeVisible()
    await expect(page.getByTestId('proposal-card-hist-rejected')).toBeVisible()

    await page.getByTestId('approvals-search-input').fill('WO-2026-0001')

    await expect(page.getByTestId('proposal-card-hist-approved')).toBeVisible()
    await expect(page.getByTestId('proposal-card-hist-rejected')).toHaveCount(0)
    await expect(page.getByTestId('proposal-card-hist-expired')).toHaveCount(0)
    await expect(page).toHaveURL(/q=WO-2026-0001/)
    expect(requests.some((search) => search.includes('q=WO-2026-0001'))).toBe(true)
    await testInfo.attach(`history-search-order-de-${label}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    if (width === 375) {
      await expectNoPageScroll(page)
      expect(await controlsShorterThan44(page.getByTestId('approvals-history-filters'))).toEqual([])
    }
    expect(errors).toEqual([])
  })

  test(`status filter rejected shows only rejected proposals with the reason (de, ${label})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, '/agent/supervision?view=all', DE_AGENT.header.title)

    await page.getByTestId('history-status-REJECTED').click()

    await expect(page.getByTestId('proposal-card-hist-rejected')).toBeVisible()
    await expect(page.getByTestId('proposal-card-hist-approved')).toHaveCount(0)
    await expect(page.getByTestId('rejection-reason-hist-rejected')).toContainText('Kunde lehnt ab')
    await expect(page).toHaveURL(/status=REJECTED/)
    await expect(page.getByTestId('history-status-REJECTED')).toHaveAttribute('data-state', 'on')
    await expect(page.getByTestId('history-status-all')).toHaveAttribute('data-state', 'off')
    await testInfo.attach(`history-status-rejected-de-${label}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('approved chip also finds executed proposals (de, 1280)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await open(page, '/agent/supervision?view=all', DE_AGENT.header.title)

  await page.getByTestId('history-status-APPROVED').click()

  await expect(page.getByTestId('history-status-APPROVED')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('proposal-card-hist-approved')).toBeVisible()
  await expect(page.getByTestId('proposal-card-hist-rejected')).toHaveCount(0)
  await testInfo.attach('history-status-approved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('filters survive a reload because they live in the URL (de)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  await open(page, '/agent/supervision?view=all&status=REJECTED&q=WO-2026-0002', DE_AGENT.header.title)
  await expect(page.getByTestId('approvals-search-input')).toHaveValue('WO-2026-0002')
  await expect(page.getByTestId('history-status-REJECTED')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('proposal-card-hist-rejected')).toBeVisible()

  await page.reload()

  await expect(page.getByTestId('approvals-search-input')).toHaveValue('WO-2026-0002')
  await expect(page.getByTestId('proposal-card-hist-rejected')).toBeVisible()
  await testInfo.attach('history-filters-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('no match shows the empty state and reset restores the list (de, 375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page, '/agent/supervision?view=all&q=gibtesnicht', DE_AGENT.header.title)
  await expect(page.getByTestId('approvals-empty-state')).toContainText(DE_AGENT.approvals.history.noResults)
  await testInfo.attach('history-empty-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  await page.getByTestId('history-reset-btn').click()

  await expect(page.getByTestId('proposal-card-hist-approved')).toBeVisible()
  await expect(page.getByTestId('approvals-empty-state')).toHaveCount(0)
})

test('a failing history query shows the error state (de, 375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page, '/agent/supervision?view=all&q=x', DE_AGENT.header.title, [], true)
  await expect(page.getByTestId('approvals-error-state')).toBeVisible()
  await testInfo.attach('history-error-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('English labels render without raw keys (en, 375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'en'] as const)
  await open(page, '/agent/supervision?view=all', enAgent.header.title)
  await expect(page.getByTestId('history-status-REJECTED')).toHaveText(enAgent.approvals.history.statusRejected)
  await expect(page.getByTestId('approvals-search-input')).toHaveAttribute('placeholder', enAgent.approvals.history.searchPlaceholder)
  await expect(page.getByTestId('approvals-history-filters')).not.toContainText('approvals.history')
  await testInfo.attach('history-filters-en-375', { body: await page.screenshot(), contentType: 'image/png' })
})
