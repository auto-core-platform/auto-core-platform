import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { WidgetDonutBody } from './DashboardWidgetDonut'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

// jsdom gives the chart no size, so Recharts draws no slices: each slice is a button here, clicked with its index.
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  PieChart: ({ children }: { children: ReactNode }) => children,
  Pie: ({ data, onClick }: { data: { name: string }[]; onClick: (entry: unknown, index: number) => void }) =>
    data.map((slice, index) => (
      <button key={slice.name} type="button" onClick={() => onClick(slice, index)}>
        Segment {slice.name}
      </button>
    )),
  Cell: () => null,
  Tooltip: () => null,
}))

function CurrentUrl() {
  const { pathname, search } = useLocation()
  return <span data-testid="url">{`${pathname}${search}`}</span>
}

registerGermanUiForTests()

afterEach(cleanup)

function renderDonut(sourceKey: string, groupByField: string, values: string[]) {
  const widget: DashboardWidget = {
    id: 'w',
    name: 'W',
    sourceKey,
    sourceLabel: sourceKey,
    href: `/${sourceKey}`,
    displayType: 'donut',
    groupByField,
    createdAt: '2026-10-01T00:00:00.000Z',
  }
  const rows = values.map((value) => ({ [groupByField]: value }))
  render(
    <MemoryRouter>
      <WidgetDonutBody widget={widget} source={dashboardWidgetSourcesByKey[sourceKey]} data={{ rows, total: rows.length, fetchedCount: rows.length, hasClientFilters: false, unsupportedFilters: [] }} />
      <CurrentUrl />
    </MemoryRouter>,
  )
}

const MODELS = Array.from({ length: 8 }, (_, index) => `Modell ${index + 1}`)

describe('donut widget legend (AUT-2864)', () => {
  it('WHEN a value can be filtered THEN its legend entry links to the filtered list', () => {
    renderDonut('vehicles', 'model', ['Golf', 'Golf', 'Polo'])
    expect(screen.getByRole('link', { name: 'Golf 2' })).toHaveAttribute('href', '/vehicles?filter_model=Golf')
  })

  it('WHEN the list has its own URL parameter THEN the legend entry links with it', () => {
    renderDonut('estimates', 'status', ['SENT'])
    expect(screen.getByRole('link', { name: /1$/ })).toHaveAttribute('href', '/estimates?status=SENT')
  })

  it.each([0, 1, 2, 3, 4])('WHEN the slice of value %i is clicked THEN its filtered list opens', (index) => {
    renderDonut('vehicles', 'model', MODELS)
    fireEvent.click(screen.getByRole('button', { name: `Segment Modell ${index + 1}` }))
    expect(screen.getByTestId('url')).toHaveTextContent(`/vehicles?filter_model=Modell+${index + 1}`)
  })

  it('WHEN the "Weitere" slice is clicked THEN the other values are listed and no list opens', () => {
    renderDonut('vehicles', 'model', MODELS)
    fireEvent.click(screen.getByRole('button', { name: 'Segment Weitere (3)' }))
    expect(within(screen.getByTestId('widget-donut-rest')).getByRole('link', { name: 'Modell 6 1' })).toHaveAttribute('href', '/vehicles?filter_model=Modell+6')
    expect(screen.getByTestId('url')).toHaveTextContent(/^\/$/)
  })

  it('WHEN the server counted all matches THEN the slices show those counts, not the fetched rows', () => {
    const source = dashboardWidgetSourcesByKey.invoices
    render(
      <MemoryRouter>
        <WidgetDonutBody
          widget={{ id: 'w', name: 'W', sourceKey: 'invoices', sourceLabel: 'invoices', href: '/sales/invoices', displayType: 'donut', groupByField: 'status', createdAt: '2026-10-01T00:00:00.000Z' }}
          source={source}
          data={{ rows: [], total: 9, fetchedCount: 0, hasClientFilters: false, unsupportedFilters: [], aggregate: { count: 9, outstanding_amount: '0.00', total_gross: '0.00', groups: [{ status: 'PAID', count: 7 }, { status: 'OVERDUE', count: 2 }] } as never }}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Bezahlt 7' })).toHaveAttribute('href', '/sales/invoices?filter_status=PAID')
  })

  it('WHEN "Weitere" is pressed THEN the other values are listed with their links, and pressed again they close', () => {
    renderDonut('vehicles', 'model', MODELS)
    const other = screen.getByRole('button', { name: 'Weitere (3) 3' })
    expect(screen.queryByTestId('widget-donut-rest')).not.toBeInTheDocument()
    fireEvent.click(other)
    expect(within(screen.getByTestId('widget-donut-rest')).getAllByRole('link')).toHaveLength(3)
    expect(other).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(other)
    expect(screen.queryByTestId('widget-donut-rest')).not.toBeInTheDocument()
  })

  it('WHEN the list cannot filter the value THEN pressing it says so and offers the whole list', () => {
    renderDonut('customers', 'last_name', ['Huber'])
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    fireEvent.click(screen.getByRole('button', { name: 'Huber 1' }))
    expect(screen.getByRole('status')).toHaveTextContent('Huber: kein Filter möglich')
    expect(screen.getByRole('link', { name: 'Alle anzeigen' })).toHaveAttribute('href', '/customers')
  })

  it('WHEN rows have no brand THEN "Unbekannt" is a button with the hint, not a link to every part', () => {
    renderDonut('inventory', 'brand', ['', '', 'Bosch'])
    expect(screen.queryByRole('link', { name: 'Unbekannt 2' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Unbekannt 2' }))
    expect(screen.getByRole('status')).toHaveTextContent('Unbekannt: kein Filter möglich')
    expect(screen.getByRole('link', { name: 'Alle anzeigen' })).toHaveAttribute('href', '/inventory')
  })

  it('WHEN "Weitere" is opened after a hint THEN the hint goes away', () => {
    renderDonut('vehicles', 'model', ['', '', ...MODELS])
    fireEvent.click(screen.getByRole('button', { name: 'Unbekannt 2' }))
    fireEvent.click(screen.getByRole('button', { name: /^Weitere/ }))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('WHEN the grouping changes THEN the hint of the previous chart is gone', () => {
    const source = dashboardWidgetSourcesByKey.customers
    const data = { rows: [{ last_name: 'Huber', type: 'PRIVATE' }], total: 1, fetchedCount: 1, hasClientFilters: false, unsupportedFilters: [] }
    const card = (groupByField: string) => (
      <MemoryRouter>
        <WidgetBody
          widget={{ id: 'w', name: 'W', sourceKey: 'customers', sourceLabel: 'customers', href: '/customers', displayType: 'donut', groupByField, createdAt: '2026-10-01T00:00:00.000Z' }}
          source={source}
          data={data}
        />
      </MemoryRouter>
    )
    const { rerender } = render(card('last_name'))
    fireEvent.click(screen.getByRole('button', { name: 'Huber 1' }))
    rerender(card('type'))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('WHEN two customers share a last name THEN the "Kunde" chart keeps them apart and filters by the full name', () => {
    const widget: DashboardWidget = { id: 'w', name: 'W', sourceKey: 'workshop-orders', sourceLabel: 'workshop-orders', href: '/workshop/orders', displayType: 'donut', groupByField: 'customer.last_name', createdAt: '2026-10-01T00:00:00.000Z' }
    const rows = [{ customer_name: 'Johanna Huber' }, { customer_name: 'Karl Huber' }]
    render(
      <MemoryRouter>
        <WidgetDonutBody widget={widget} source={dashboardWidgetSourcesByKey['workshop-orders']} data={{ rows, total: 2, fetchedCount: 2, hasClientFilters: false, unsupportedFilters: [] }} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Karl Huber 1' })).toHaveAttribute('href', '/workshop/orders?filter_customer.last_name=Karl+Huber')
    expect(screen.getByRole('link', { name: 'Johanna Huber 1' })).toBeInTheDocument()
  })
})
