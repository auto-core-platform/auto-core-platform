import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'
import { stringifyValue, getValueByPath } from './utils'
import { normalizeWidgetRows } from './widget-row-normalizers'

registerGermanUiForTests()
afterEach(cleanup)

/** A row as `GET /api/vehicles/pickerl-due` sends it: nested customer and pickerl_due, ids and internal fields included. */
const API_ROW = {
  id: 'veh-1',
  tenant_id: 'tenant-secret',
  plate: 'W-123AB',
  make: 'VW',
  model: 'Golf',
  customer: { id: 'cust-1', tenant_id: 'tenant-secret', type: 'PRIVATE', first_name: 'Demo', last_name: 'Kunde', block_level: 'NONE' },
  pickerl_due: { status: 'DUE_SOON', due_month: '2026-08' },
}
const UNKNOWN_ROW = { id: 'veh-2', plate: 'W-999ZZ', make: 'Audi', model: 'A4', customer: null }

const widget = (displayType: DashboardWidget['displayType']): DashboardWidget => ({
  id: 'w', name: 'W', sourceKey: 'pickerl-due', sourceLabel: 'Pickerl', href: '/vehicles/pickerl-due', displayType,
  groupByField: displayType === 'donut' ? 'status' : undefined, createdAt: '2026-10-01T00:00:00.000Z',
})

function renderBody(displayType: DashboardWidget['displayType'], rows: unknown[]) {
  return render(
    <MemoryRouter>
      <WidgetBody widget={widget(displayType)} source={dashboardWidgetSourcesByKey['pickerl-due']} data={{ rows, total: rows.length, fetchedCount: rows.length, hasClientFilters: false, unsupportedFilters: [] }} />
    </MemoryRouter>,
  )
}

describe('pickerl-due widget rows (AUT-2336)', () => {
  it('WHEN the API sends nested rows THEN every preview field has a flat value', () => {
    const [row] = normalizeWidgetRows('pickerl-due', [API_ROW])
    const source = dashboardWidgetSourcesByKey['pickerl-due']
    for (const field of source.listPreviewFields) {
      expect(stringifyValue(getValueByPath(row, field)), field).not.toBe('')
    }
    expect(getValueByPath(row, 'vehicle')).toBe('VW Golf')
    expect(getValueByPath(row, 'customer')).toBe('Demo Kunde')
    expect(getValueByPath(row, 'status')).toBe('DUE_SOON')
  })

  it('WHEN a list widget shows the row THEN it has plate, vehicle, customer, status label and month, and no JSON or ids', () => {
    renderBody('list', normalizeWidgetRows('pickerl-due', [API_ROW]))
    const text = screen.getByRole('listitem').textContent ?? ''
    expect(text).toBe('W-123AB · VW Golf · Demo Kunde · Bald fällig · 08/2026')
    expect(text).not.toMatch(/[{}"]|tenant|cust-1/)
  })

  it('WHEN a vehicle has no Pickerl data or customer THEN the status is "Unbekannt" and no value turns into JSON', () => {
    const rows = normalizeWidgetRows('pickerl-due', [UNKNOWN_ROW])
    expect(getValueByPath(rows[0], 'status')).toBe('UNKNOWN')
    renderBody('list', rows)
    expect(screen.getByRole('listitem').textContent).toBe('W-999ZZ · Audi A4 · Unbekannt')
  })

  it('WHEN the donut groups by status THEN the rows fall into the list statuses (1 Bald fällig, 2 Unbekannt)', () => {
    const rows = normalizeWidgetRows('pickerl-due', [API_ROW, UNKNOWN_ROW, { ...UNKNOWN_ROW, id: 'veh-3' }])
    expect(getValueByPath(rows[0], 'status')).toBe('DUE_SOON')
    expect(rows.filter((row) => getValueByPath(row, 'status') === 'UNKNOWN')).toHaveLength(2)
  })

  it('leaves the rows of other sources untouched', () => {
    const rows = [{ id: 'a', customer: { last_name: 'X' } }]
    expect(normalizeWidgetRows('vendors', rows)).toBe(rows)
  })
})

describe('company without a contact person in the widgets (AUT-2994)', () => {
  const company = { type: 'COMPANY', company_name: 'Taxi Muster KG', first_name: '', last_name: '' }

  it.each([
    ['workshop-orders', 'customer.last_name', { customer: company }],
    ['invoices', 'customer.last_name', { customer: company }],
    ['sales-orders', 'customer.last_name', { customer: company }],
    ['gewaehrleistung-due', 'customer.last_name', { customer: company, vehicle: { make: 'VW', model: 'Golf' } }],
    ['customers', 'last_name', company],
    ['customers', 'last_name', { ...company, first_name: 'Eva' }],
  ])('%s rows carry the company name in %s', (sourceKey, field, apiRow) => {
    const [row] = normalizeWidgetRows(sourceKey, [apiRow])
    expect(getValueByPath(row, field)).toBe('Taxi Muster KG')
  })

  it.each([
    ['a private customer', { type: 'PRIVATE', company_name: null, first_name: 'Demo', last_name: 'Kunde' }],
    ['the contact person of a company', { ...company, first_name: 'Eva', last_name: 'Kunde' }],
  ])('keeps the stored last name of %s, so saved filters still match', (_label, customer) => {
    const [row] = normalizeWidgetRows('invoices', [{ customer }])
    expect(getValueByPath(row, 'customer.last_name')).toBe('Kunde')
  })

  it('leaves a row without a customer as it is', () => {
    expect(normalizeWidgetRows('sales-orders', [{ id: 'a', customer: null }])).toEqual([{ id: 'a', customer: null, customer_name: '' }])
  })
})

describe('stringifyValue never renders objects as JSON (AUT-2336)', () => {
  it.each([
    [{ id: 'x', tenant_id: 'y' }],
    [[{ id: 'x' }]],
  ])('WHEN the value is %j THEN the text is empty', (value) => {
    expect(stringifyValue(value)).toBe('')
  })

  it('keeps scalars and arrays of scalars', () => {
    expect(stringifyValue(['a', 2])).toBe('a, 2')
    expect(stringifyValue(0)).toBe('0')
    expect(stringifyValue(null)).toBe('')
  })
})
