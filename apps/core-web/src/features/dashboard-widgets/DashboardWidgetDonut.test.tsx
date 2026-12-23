import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { WidgetDonutBody } from './DashboardWidgetDonut'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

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
    </MemoryRouter>,
  )
}

const MODELS = Array.from({ length: 8 }, (_, index) => `Modell ${index + 1}`)

describe('donut widget legend (AUT-2864)', () => {
  it('WHEN a value can be filtered THEN its legend entry links to the filtered list', () => {
    renderDonut('vehicles', 'model', ['Golf', 'Golf', 'Polo'])
    expect(screen.getByRole('link', { name: 'Golf 2' })).toHaveAttribute('href', '/vehicles?filter_model=Golf')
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
})
