import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { dashboardWidgetSourcesByKey } from './sources'
import { formatFieldValue } from './utils'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

afterEach(cleanup)

/** Wire value and the label the source list shows for it (DE), per source with an enum field. */
const ENUM_CASES = [
  { sourceKey: 'workshop-orders', field: 'status', raw: 'INTAKE', label: 'Annahme' },
  { sourceKey: 'sales-orders', field: 'status', raw: 'CONFIRMED', label: 'Bestätigt' },
  { sourceKey: 'purchase-bills', field: 'status', raw: 'PAID', label: 'Bezahlt' },
  { sourceKey: 'invoices', field: 'status', raw: 'PAID', label: 'Bezahlt' },
  { sourceKey: 'purchase-orders', field: 'status', raw: 'RECEIVED', label: 'Empfangen' },
  { sourceKey: 'inventory', field: 'status', raw: 'IN_STOCK', label: 'Auf Lager' },
  { sourceKey: 'pickerl-due', field: 'status', raw: 'DUE_SOON', label: 'Bald fällig' },
  { sourceKey: 'pickerl-due', field: 'status', raw: 'IN_GRACE', label: 'In Nachfrist' },
  { sourceKey: 'pickerl-due', field: 'status', raw: 'OVERDUE', label: 'Abgelaufen' },
  { sourceKey: 'pickerl-due', field: 'pickerl_due.due_month', raw: '2026-08', label: '08/2026' },
  { sourceKey: 'customers', field: 'type', raw: 'PRIVATE', label: 'Privat' },
  { sourceKey: 'credit-notes', field: 'status', raw: 'FINALIZED', label: 'Abgeschlossen' },
  { sourceKey: 'estimates', field: 'status', raw: 'DECLINED', label: 'Abgelehnt' },
  { sourceKey: 'gewaehrleistung-due', field: 'gewaehrleistung_ends_on', raw: '2026-12-19T00:00:00.000Z', label: '19.12.2026' },
  { sourceKey: 'workshop-pick-list', field: 'status', raw: 'INTAKE', label: 'Annahme' },
  { sourceKey: 'stock-transfers', field: 'status', raw: 'SHIPPED', label: 'Versendet' },
] as const

/** API rows nest some fields (`pickerl_due.due_month`); build the row the way the API sends it. */
function rowWithValue(path: string, value: string): Record<string, unknown> {
  return path.split('.').reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as Record<string, unknown>
}

function widgetFor(sourceKey: string): DashboardWidget {
  return {
    id: 'w',
    name: 'W',
    sourceKey,
    sourceLabel: sourceKey,
    href: '/x',
    displayType: 'list',
    createdAt: '2026-10-01T00:00:00.000Z',
  }
}

describe('dashboard widget enum labels (AUT-1254)', () => {
  it('covers every source that has an enum field', () => {
    const withEnum = Object.values(dashboardWidgetSourcesByKey)
      .filter((source) => source.fields.some((field) => field.enumFormat))
      .map((source) => source.sourceKey)
    expect(withEnum.sort()).toEqual([...new Set(ENUM_CASES.map((c) => c.sourceKey))].sort())
  })

  it.each(ENUM_CASES)('WHEN $sourceKey has $raw THEN the label is "$label" (donut legend, tooltip and group name)', ({ sourceKey, field, raw, label }) => {
    const text = formatFieldValue(raw, dashboardWidgetSourcesByKey[sourceKey], field)
    expect(text).toBe(label)
  })

  it.each(ENUM_CASES.filter((c) => dashboardWidgetSourcesByKey[c.sourceKey].listPreviewFields.includes(c.field)))('WHEN $sourceKey lists $raw THEN the list preview shows "$label", not the code', ({ sourceKey, field, raw, label }) => {
    const source = dashboardWidgetSourcesByKey[sourceKey]
    render(
      <MemoryRouter>
        <WidgetBody widget={widgetFor(sourceKey)} source={source} data={{ rows: [rowWithValue(field, raw)], total: 1, fetchedCount: 1, hasClientFilters: false, unsupportedFilters: [] }} />
      </MemoryRouter>,
    )
    const text = screen.getByRole('listitem').textContent ?? ''
    expect(text).toContain(label)
    expect(text).not.toContain(raw)
  })

  it('WHEN a status code is unknown or empty THEN no raw code and no crash', () => {
    const source = dashboardWidgetSourcesByKey['workshop-orders']
    expect(formatFieldValue('SOME_NEW_CODE', source, 'status')).not.toContain('SOME_NEW_CODE')
    expect(formatFieldValue(undefined, source, 'status')).toBe('')
    expect(formatFieldValue('XYZ', dashboardWidgetSourcesByKey.customers, 'type')).toBe('Unbekannt')
  })

  it('WHEN a field is not an enum THEN the value stays as sent', () => {
    const source = dashboardWidgetSourcesByKey['workshop-orders']
    expect(formatFieldValue('WO-2026-0003', source, 'order_number')).toBe('WO-2026-0003')
  })
})

describe('dashboard metric widget label (AUT-1782)', () => {
  it('WHEN a role-template widget stores the source key as label THEN the metric shows the translated source name, not the key', () => {
    const source = dashboardWidgetSourcesByKey['gewaehrleistung-due']
    render(
      <MemoryRouter>
        <WidgetBody
          widget={{ ...widgetFor('gewaehrleistung-due'), displayType: 'metric', metricCalculation: 'count' }}
          source={source}
          data={{ rows: [], total: 3, fetchedCount: 0, hasClientFilters: false, unsupportedFilters: [] }}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Gewährleistung endet')).toBeInTheDocument()
    expect(screen.queryByText('gewaehrleistung-due')).not.toBeInTheDocument()
  })
})

describe('dashboard widget repeated texts (AUT-2691)', () => {
  const bills = dashboardWidgetSourcesByKey['purchase-bills']
  const bill = (number: string, status: string) => ({ vendor_invoice_number: number, vendor: { name: 'Lieferant' }, status })
  const renderRows = (rows: unknown[]) =>
    render(
      <MemoryRouter>
        <WidgetBody widget={widgetFor('purchase-bills')} source={bills} data={{ rows, total: rows.length, fetchedCount: rows.length, hasClientFilters: false, unsupportedFilters: [] }} />
      </MemoryRouter>,
    )

  it('WHEN all rows share one status THEN no row shows it', () => {
    renderRows([bill('ER-1', 'POSTED'), bill('ER-2', 'POSTED')])
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items).toEqual(['ER-1 · Lieferant', 'ER-2 · Lieferant'])
  })

  it('WHEN the statuses differ THEN every row shows its status (never hidden)', () => {
    renderRows([bill('ER-1', 'POSTED'), bill('ER-2', 'DRAFT')])
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items).toEqual(['ER-1 · Lieferant · Gebucht', 'ER-2 · Lieferant · Entwurf'])
  })

  it('WHEN all estimate rows share one status THEN no row shows it', () => {
    const estimates = dashboardWidgetSourcesByKey.estimates
    const row = (number: string) => ({ estimate_number: number, customer_name: 'Demo Kunde', status: 'SENT' })
    render(
      <MemoryRouter>
        <WidgetBody widget={widgetFor('estimates')} source={estimates} data={{ rows: [row('KV-1'), row('KV-2')], total: 2, fetchedCount: 2, hasClientFilters: false, unsupportedFilters: [] }} />
      </MemoryRouter>,
    )
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items).toEqual(['KV-1 · Demo Kunde', 'KV-2 · Demo Kunde'])
  })

  it('WHEN a single row is shown THEN its status stays', () => {
    renderRows([bill('ER-1', 'POSTED')])
    expect(screen.getByRole('listitem').textContent).toBe('ER-1 · Lieferant · Gebucht')
  })

  it('WHEN the card title already names the source THEN the count has no caption; a custom title keeps it', () => {
    const metric = (name: string): DashboardWidget => ({ ...widgetFor('purchase-bills'), name, displayType: 'metric', metricCalculation: 'count' })
    const data = { rows: [], total: 3, fetchedCount: 0, hasClientFilters: false, unsupportedFilters: [] }
    const { rerender } = render(
      <MemoryRouter>
        <WidgetBody widget={metric('Eingangsrechnungen gesamt')} source={bills} data={data} />
      </MemoryRouter>,
    )
    expect(screen.queryByText('Eingangsrechnungen')).not.toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <WidgetBody widget={metric('Offen')} source={bills} data={data} />
      </MemoryRouter>,
    )
    expect(screen.getByText('Eingangsrechnungen')).toBeInTheDocument()
  })

  it('WHEN Pickerl rows share status and due month THEN the status is left out but the month stays in every row', () => {
    const pickerl = dashboardWidgetSourcesByKey['pickerl-due']
    const row = (plate: string) => ({ plate, vehicle: 'VW Golf', customer: 'Demo Kunde', status: 'DUE_SOON', pickerl_due: { due_month: '2026-08' } })
    render(
      <MemoryRouter>
        <WidgetBody widget={widgetFor('pickerl-due')} source={pickerl} data={{ rows: [row('W-PK05'), row('W-PK06')], total: 2, fetchedCount: 2, hasClientFilters: false, unsupportedFilters: [] }} />
      </MemoryRouter>,
    )
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items).toEqual(['W-PK05 · VW Golf · Demo Kunde · 08/2026', 'W-PK06 · VW Golf · Demo Kunde · 08/2026'])
  })
})
