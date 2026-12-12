import i18n from 'i18next'
import { describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { dashboardWidgetSourcesByKey } from './sources'
import { describeWidgetFilters, findIdenticalWidget, nameWithFilters } from './widget-filter-name'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

const t = i18n.getFixedT('de', 'common') as Parameters<typeof describeWidgetFilters>[2]
const orders = dashboardWidgetSourcesByKey['workshop-orders']
const customers = dashboardWidgetSourcesByKey.customers

describe('describeWidgetFilters', () => {

  it('shows an order status as its label, not the code', () => {
    expect(describeWidgetFilters(orders, '/workshop/orders?filter_status=INTAKE', t)).toEqual(['Annahme'])
  })

  it('shows a quick filter as the label of the list chip', () => {
    expect(describeWidgetFilters(orders, '/workshop/orders?filter_status=open', t)).toEqual(['Offen'])
    expect(describeWidgetFilters(orders, '/workshop/orders?filter_status=ready', t)).toEqual(['Fertig – nicht abgerechnet'])
  })

  it('shows a status list as labels and drops ids and days', () => {
    expect(
      describeWidgetFilters(orders, '/workshop/orders?filter_statuses=INTAKE,IN_PROGRESS&filter_customer_id=abc&filter_scheduled_from=today', t),
    ).toEqual(['Annahme, In Bearbeitung'])
  })

  it('adds the search term in quotes and an enum filter of another source', () => {
    expect(describeWidgetFilters(customers, '/customers?filter_type=PRIVATE&search=Wien', t)).toEqual(['Privat', 'Suche „Wien“'])
  })

  it('shortens a long search term', () => {
    const [part] = describeWidgetFilters(customers, `/customers?search=${'a'.repeat(50)}`, t)
    expect(part).toBe(`Suche „${'a'.repeat(30)}…“`)
  })

  it('returns nothing for an unfiltered list', () => {
    expect(describeWidgetFilters(customers, '/customers?search=', t)).toEqual([])
  })
})

describe('nameWithFilters', () => {
  it('joins the title and the filters with a middle dot', () => {
    expect(nameWithFilters('Werkstattaufträge', ['Annahme'])).toBe('Werkstattaufträge · Annahme')
  })
})

describe('findIdenticalWidget', () => {
  const widget = (overrides: Partial<DashboardWidget>): DashboardWidget => ({
    id: 'w',
    name: 'W',
    sourceKey: 'workshop-orders',
    sourceLabel: 'Werkstattaufträge',
    href: '/workshop/orders?filter_status=INTAKE',
    displayType: 'list',
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  })

  it('matches the same source, href and presentation', () => {
    const existing = widget({})
    expect(findIdenticalWidget([existing], 'workshop-orders', existing.href, { displayType: 'list' })).toBe(existing)
  })

  it.each([
    ['href', { href: '/workshop/orders?filter_status=COMPLETED' }],
    ['source', { sourceKey: 'customers' }],
    ['display type', { displayType: 'donut' as const, groupByField: 'status' }],
  ])('does not match another %s', (_label, overrides) => {
    expect(findIdenticalWidget([widget(overrides)], 'workshop-orders', '/workshop/orders?filter_status=INTAKE', { displayType: 'list' })).toBeUndefined()
  })
})
