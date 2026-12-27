import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { InventoryCostSummary } from '@/api/inventory'
import { deInventory } from '@/test/de-inventory'
import { InventoryCostSummaryFields } from './InventoryCostSummaryFields'

const SUMMARY: InventoryCostSummary = {
  average_unit_cost: '25.0000',
  valued_quantity: '10.000',
  stock_value: '250.00',
  last_purchase: { unit_cost: '30.0000', booked_at: '2026-10-16T12:00:00.000Z' },
}
const EMPTY: InventoryCostSummary = { average_unit_cost: null, valued_quantity: '0.000', stock_value: null, last_purchase: null }

const renderFields = (cost_summary?: InventoryCostSummary) =>
  render(<InventoryCostSummaryFields item={{ price: 20, cost_price: 10, cost_summary }} />)

const text = () => screen.getByTestId('cost-summary').textContent?.replace(/\s/g, ' ') ?? ''

afterEach(() => cleanup())

describe('InventoryCostSummaryFields', () => {
  it('shows average, last purchase with date, stock value and the margin on the average', () => {
    renderFields(SUMMARY)
    expect(text()).toContain(deInventory.costSummary.marginAverage)
    expect(text()).toContain('€ 25,00')
    expect(text()).toContain('€ 30,00 · 16.10.2026')
    expect(text()).toContain('€ 250,00')
    expect(text()).toContain('-25')
    expect(screen.getByText(deInventory.priceMargin.belowAverage)).toBeInTheDocument()
  })

  it('shows dashes and the margin on the purchase price without stock', () => {
    renderFields(EMPTY)
    expect(text()).toContain(deInventory.costSummary.marginCost)
    expect(text()).toContain('50')
    expect(text()).toContain('–')
  })

  it('renders nothing when the API sent no figures (no purchase cost right)', () => {
    const { container } = renderFields(undefined)
    expect(container).toBeEmptyDOMElement()
  })
})
