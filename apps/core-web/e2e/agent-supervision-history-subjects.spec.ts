import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-2801: customer, vehicle and appointment proposals found by name or plate show up in the history.
 * The matching itself is proven against the database in apps/core-api/test/agent-proposal-search.e2e-spec.ts.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const proposal = (id: string, actionType: string, payload: Record<string, unknown>) => ({
  id,
  tenant_id: 'test-tenant',
  trace_id: `${id}-1111-1111-1111-111111111111`,
  action_type: actionType,
  tier: 'PROPOSE',
  status: 'EXECUTED',
  payload_json: payload,
  effective_summary: null,
  workshop_order_summary: null,
  preview_json: null,
  decided_by: 'user-1',
  decided_by_name: 'Werkstattleiter',
  decided_by_email: null,
  decided_at: '2026-10-05T12:00:00.000Z',
  reason: null,
  expires_at: '2026-10-11T12:00:00.000Z',
  created_at: '2026-10-04T12:00:00.000Z',
  updated_at: '2026-10-04T12:00:00.000Z',
})

const CUSTOMER = proposal('hist-customer', 'customer.create', {
  action: 'customer.create',
  fields: { customer_type: 'PRIVATE', first_name: 'Greta', last_name: 'Grabner' },
})
const VEHICLE = proposal('hist-vehicle', 'vehicle.create', {
  action: 'vehicle.create',
  fields: { make: 'Skoda', model: 'Kodiaq', year: 2024, plate: 'W 24225 A' },
})
const APPOINTMENT = proposal('hist-appointment', 'workshop.public_appointment', {
  customer: { name: 'Tina Termin', email: 'tina@example.com' },
  vehicle: { plate: 'G 555 XY' },
  scheduled_start_at: '2026-10-12T08:00:00.000Z',
})

const RESULTS: Record<string, unknown[]> = {
  '': [CUSTOMER, VEHICLE, APPOINTMENT],
  Grabner: [CUSTOMER],
  'W 24225 A': [VEHICLE],
  Termin: [APPOINTMENT],
}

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

async function open(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: [], next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) =>
    route.fulfill(json({ data: RESULTS[new URL(route.request().url()).searchParams.get('q') ?? ''] ?? [] })),
  )
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision?view=all')
}

for (const [slug, query, id] of [
  ['customer', 'Grabner', CUSTOMER.id],
  ['vehicle', 'W 24225 A', VEHICLE.id],
  ['appointment', 'Termin', APPOINTMENT.id],
] as const) {
  test(`history search shows the ${slug} proposal (de, 375)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 1200 })
    const errors = watchErrors(page)
    await open(page)
    await expect(page.getByTestId(`proposal-card-${VEHICLE.id}`)).toBeVisible()

    await page.getByTestId('approvals-search-input').fill(query)

    await expect(page.getByTestId(`proposal-card-${id}`)).toBeVisible()
    await expect(page.locator('[data-testid^="proposal-card-hist-"]')).toHaveCount(1)
    await expectNoPageScroll(page)
    expect(await controlsShorterThan44(page.getByTestId('approvals-history-filters'))).toEqual([])
    await testInfo.attach(`history-search-${slug}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}
