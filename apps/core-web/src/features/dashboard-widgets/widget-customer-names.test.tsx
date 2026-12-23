import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { resolveWidgetRequest, filterWidgetRows } from './data-source-registry'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'
import { getValueByPath } from './utils'
import { normalizeWidgetRows } from './widget-row-normalizers'

registerGermanUiForTests()
afterEach(cleanup)

const COMPANY = { id: 'c1', type: 'COMPANY', company_name: 'Leitner Bau GmbH', first_name: 'Sepp', last_name: 'Leitner' }
const PRIVATE = { id: 'c2', type: 'PRIVATE', company_name: null, first_name: 'Johanna', last_name: 'Huber' }

// Only formatted, never compared with today.
const START = '2026-03-02T07:00:00.000Z'
const DUE = '2026-03-16T12:00:00.000Z'

function renderList(sourceKey: string, apiRows: unknown[]) {
  const rows = normalizeWidgetRows(sourceKey, apiRows)
  const widget: DashboardWidget = { id: 'w', name: 'W', sourceKey, sourceLabel: sourceKey, href: '/x', displayType: 'list', createdAt: '2026-01-01T00:00:00.000Z' }
  render(
    <MemoryRouter>
      <WidgetBody widget={widget} source={dashboardWidgetSourcesByKey[sourceKey]} data={{ rows, total: rows.length, fetchedCount: rows.length, hasClientFilters: false, unsupportedFilters: [] }} />
    </MemoryRouter>,
  )
  return screen.queryAllByRole('listitem').map((item) => item.textContent)
}

describe('dashboard list widgets name customers like the lists (AUT-2858)', () => {
  it.each(['workshop-orders', 'invoices', 'sales-orders', 'gewaehrleistung-due'])(
    'WHEN %s lists a company and a private customer THEN the company name and "Vorname Nachname" show',
    (sourceKey) => {
      const [company, person] = renderList(sourceKey, [{ customer: COMPANY }, { customer: PRIVATE }])
      expect(company).toContain('Leitner Bau GmbH')
      expect(person).toContain('Johanna Huber')
    },
  )

  it('WHEN the customers widget lists them THEN the company name and "Vorname Nachname" show', () => {
    expect(renderList('customers', [{ ...COMPANY, email: 'bau@example.test' }, PRIVATE])).toEqual([
      'Leitner Bau GmbH · bau@example.test',
      'Johanna Huber',
    ])
  })

  it('WHEN a workshop order has plate and appointment THEN the row shows number, plate, customer, appointment and status', () => {
    const [row] = renderList('workshop-orders', [{ order_number: 'WO-1', customer: PRIVATE, vehicle: { plate: 'W-123AB' }, scheduled_start_at: START, status: 'INTAKE' }])
    expect(row).toBe(`WO-1 · W-123AB · Johanna Huber · ${formatDateTime(START)} · Annahme`)
  })

  it('WHEN an order has no customer and no appointment THEN the empty parts are left out', () => {
    const [row] = renderList('workshop-orders', [{ customer: null, vehicle: { plate: 'W-123AB' }, scheduled_start_at: null, status: 'INTAKE' }])
    expect(row).toBe('W-123AB · Annahme')
  })

  it('WHEN an invoice is open THEN the row shows number, customer, open amount, due date and status', () => {
    const [row] = renderList('invoices', [{ invoice_number: 'RE-1', customer: COMPANY, outstanding_amount: '70.00', due_date: DUE, status: 'ISSUED' }])
    expect(row).toBe(`RE-1 · Leitner Bau GmbH · offen ${formatCurrency(70)} · fällig ${formatDate(DUE)} · Ausgestellt`)
  })

  it('WHEN a list has no rows THEN no row is rendered', () => {
    expect(renderList('invoices', [])).toEqual([])
  })
})

describe('customer grouping and its segment filter (AUT-2858)', () => {
  const ORDERS = normalizeWidgetRows('workshop-orders', [
    { customer: PRIVATE },
    { customer: { ...PRIVATE, id: 'c3', first_name: 'Karl' } },
  ])

  it('WHEN two customers share a last name THEN the grouping value differs', () => {
    const field = dashboardWidgetSourcesByKey['workshop-orders'].fields.find((entry) => entry.key === 'customer.last_name')
    expect(ORDERS.map((row) => getValueByPath(row, field?.valueKey ?? ''))).toEqual(['Johanna Huber', 'Karl Huber'])
  })

  it('WHEN a widget is saved from the segment filter THEN it keeps exactly that customer', () => {
    const request = resolveWidgetRequest('/workshop/orders?filter_customer.last_name=Karl+Huber')
    expect(filterWidgetRows(ORDERS, request)).toEqual([ORDERS[1]])
  })

  it('WHEN a widget saved earlier filters by a company contact\'s last name THEN the company order stays', () => {
    const rows = normalizeWidgetRows('workshop-orders', [{ customer: { ...COMPANY, company_name: 'Muster KFZ GmbH', last_name: 'Huber' } }, { customer: { ...PRIVATE, last_name: 'Maier' } }])
    const request = resolveWidgetRequest('/workshop/orders?filter_customer.last_name=Huber')
    expect(filterWidgetRows(rows, request)).toEqual([rows[0]])
  })
})
