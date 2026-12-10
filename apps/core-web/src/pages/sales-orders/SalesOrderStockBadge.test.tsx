import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'

describe('SalesOrderStockBadge', () => {
  afterEach(cleanup)

  it.each([
    [4, 'in-stock', 'verfügbar 4'],
    [0, 'out-of-stock', 'nicht auf Lager'],
    [null, 'out-of-stock', 'nicht auf Lager'],
    [undefined, 'out-of-stock', 'nicht auf Lager'],
  ])('renders %s as %s', (available, state, text) => {
    const { container } = render(<SalesOrderStockBadge available={available} />)
    const badge = container.querySelector('[data-stock-state]')
    expect(badge).toHaveAttribute('data-stock-state', state)
    expect(badge).toHaveTextContent(text)
  })
})
