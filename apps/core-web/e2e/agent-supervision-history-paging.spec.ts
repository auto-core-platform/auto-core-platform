import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import enAgent from '../../../locales/en/agent.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2800: the all-status history names the total and loads older proposals. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** 147 proposals, newest first; every 10th is rejected, the oldest one among them. */
const ALL = Array.from({ length: 147 }, (_, index) => {
  const n = 147 - index
  const status = n % 10 === 1 ? 'REJECTED' : 'EXPIRED'
  const at = new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString()
  return {
    id: `p-${n}`,
    tenant_id: 'test-tenant',
    trace_id: `${n}-trace`,
    action_type: 'workshop_order.add_line',
    tier: 'PROPOSE',
    status,
    payload_json: { description: `Bremsbelag Nr. ${n}` },
    effective_summary: { target_type: 'WorkshopOrder', target_id: 'wo-1', amount_eur: 100 },
    workshop_order_summary: null,
    preview_json: null,
    decided_by: null,
    decided_by_name: null,
    decided_by_email: null,
    decided_at: null,
    reason: null,
    expires_at: at,
    created_at: at,
    updated_at: at,
  }
})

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

/** Mock that filters and pages like the server does (cursor = offset here). */
async function open(page: Page, url: string, header: string, failOlderPages = 0) {
  let failures = failOlderPages
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: [], next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const params = new URL(route.request().url()).searchParams
    const cursor = Number(params.get('cursor') ?? 0)
    if (cursor && failures > 0) {
      failures -= 1
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    }
    const q = (params.get('q') ?? '').toLowerCase()
    const status = params.get('status')
    const matches = ALL.filter(
      (item) => (!status || item.status === status) && (!q || item.payload_json.description.toLowerCase().includes(q)),
    )
    const end = cursor + Number(params.get('limit') ?? 50)
    return route.fulfill(
      json({
        data: matches.slice(cursor, end),
        total: cursor ? null : matches.length,
        next_cursor: end < matches.length ? String(end) : null,
      }),
    )
  })
  await new AutoCorePage(page, header).navigate(url)
}

const countText = (template: string, loaded: number, total: number) =>
  template.replace('{{loaded}}', String(loaded)).replace('{{total}}', String(total))

const cards = (page: Page) => page.locator('[data-testid^="proposal-card-p-"]')

for (const [lang, agent, loadMore] of [
  ['de', DE_AGENT, deCommon.dataTable.infinite.loadMore],
  ['en', enAgent, enCommon.dataTable.infinite.loadMore],
] as const) {
  test(`history shows 100 of 147 and loads the rest (${lang}, 375)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang] as const)
    const errors = watchErrors(page)
    await open(page, '/agent/supervision?view=all', agent.header.title)

    await expect(page.getByTestId('history-count')).toHaveText(countText(agent.approvals.history.count, 100, 147))
    await expect(cards(page)).toHaveCount(100)
    await expect(cards(page).first()).toHaveAttribute('data-testid', 'proposal-card-p-147')
    await testInfo.attach(`history-paging-count-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    const button = page.getByTestId('history-load-more-btn')
    await expect(button).toHaveText(loadMore)
    await button.scrollIntoViewIfNeeded()
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach(`history-paging-first-page-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })

    await button.click()

    await expect(cards(page)).toHaveCount(147)
    await expect(page.getByTestId('history-count')).toHaveText(countText(agent.approvals.history.count, 147, 147))
    await expect(button).toHaveCount(0)
    await page.getByTestId('proposal-card-p-1').scrollIntoViewIfNeeded()
    await testInfo.attach(`history-paging-all-loaded-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(page.getByTestId('approvals-history-filters'))).toEqual([])
    expect(errors).toEqual([])
  })
}

test('search and status reach entries beyond the first page (de, 1280)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const errors = watchErrors(page)
  await open(page, '/agent/supervision?view=all', DE_AGENT.header.title)
  await expect(cards(page)).toHaveCount(100)

  await page.getByTestId('history-status-REJECTED').click()

  await expect(page.getByTestId('history-count')).toHaveText(countText(DE_AGENT.approvals.history.count, 15, 15))
  await expect(page.getByTestId('proposal-card-p-1')).toBeAttached()
  await testInfo.attach('history-paging-status-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByTestId('approvals-search-input').fill('Nr. 21')

  await expect(page.getByTestId('history-count')).toHaveText(countText(DE_AGENT.approvals.history.count, 1, 1))
  await expect(page.getByTestId('proposal-card-p-21')).toBeVisible()
  await testInfo.attach('history-paging-search-old-entry-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('a failed older page keeps the list and can be retried (de, 375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page, '/agent/supervision?view=all', DE_AGENT.header.title, 2)
  const button = page.getByTestId('history-load-more-btn')

  await button.click()

  await expect(page.getByTestId('history-load-more-error')).toBeVisible()
  await expect(cards(page)).toHaveCount(100)
  await expect(page.getByTestId('approvals-error-state')).toHaveCount(0)
  await button.scrollIntoViewIfNeeded()
  await testInfo.attach('history-paging-load-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await expect(async () => {
    if (await button.count()) await button.click()
    await expect(cards(page)).toHaveCount(147, { timeout: 1000 })
  }).toPass()
  await expect(page.getByTestId('history-load-more-error')).toHaveCount(0)
})
