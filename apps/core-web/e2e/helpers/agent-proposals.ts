import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { DE_AGENT } from './de-agent'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

export const ORDER_ID = '6fd17060-0000-4000-8000-000000000052'

export type ProposalFixture = ReturnType<typeof agentProposal>

type OrderSummary = {
  customer_id: string | null
  vehicle_id: string | null
  order_number: string
  customer_name: string
  vehicle_registration: string
  vehicle_description: string
  site_name: string
  site_id: string
  in_active_site: boolean
  is_locked?: boolean
}

export const DEFAULT_ORDER: OrderSummary = {
  customer_id: null,
  vehicle_id: null,
  order_number: 'WO-2026-0052',
  customer_name: 'Max Mustermann',
  vehicle_registration: 'G-12345AB',
  vehicle_description: '2018 VW Golf VII',
  site_name: 'Wien',
  site_id: 'site-wien',
  in_active_site: true,
  is_locked: false,
}

/** Pending agent proposal; `order: null` means no linked workshop order. */
export function agentProposal(
  id: string,
  opts: {
    actionType?: string
    tier?: string
    payload?: Record<string, unknown>
    order?: Partial<OrderSummary> | null
  } = {},
) {
  const order = opts.order === null ? null : { ...DEFAULT_ORDER, ...opts.order }
  return {
    id,
    tenant_id: 'test-tenant',
    trace_id: `${id}-1111-1111-1111-111111111111`,
    action_type: opts.actionType ?? 'workshop_order.add_line',
    tier: opts.tier ?? 'PROPOSE',
    status: 'PENDING',
    payload_json: opts.payload ?? {},
    effective_summary: { target_type: order ? 'WorkshopOrder' : null, target_id: order ? ORDER_ID : null, amount_eur: null },
    workshop_order_summary: order ? { id: ORDER_ID, ...order } : null,
    preview_json: null,
    decided_by: null,
    decided_at: null,
    reason: null,
    reason_code: null,
    expires_at: '2026-10-11T12:00:00.000Z',
    created_at: '2026-10-04T12:00:00.000Z',
    updated_at: '2026-10-04T12:00:00.000Z',
  }
}

export function watchErrors(page: Page): string[] {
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

export async function openSupervision(page: Page, proposals: ProposalFixture[] | (() => ProposalFixture[]), sites: unknown[] = []) {
  const current = () => (typeof proposals === 'function' ? proposals() : proposals)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(sites)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(
      json({
        data: current().map((item) => ({ kind: 'PENDING_APPROVAL', entity_id: item.id, site_id: 'site-graz', reason: 'AGENT_PROPOSAL_PENDING', created_at: item.created_at, due_at: null, record_link: '/agent/supervision', allowed_action: 'APPROVE_REJECT' })),
        next_cursor: null,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => route.fulfill(json({ data: current() })))
  await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
}
