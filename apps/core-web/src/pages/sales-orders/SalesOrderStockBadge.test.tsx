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
  it.each([
    [22, 100, 'verfügbar 22, 78 fehlen'],
    [0, 1, 'verfügbar 0, 1 fehlt'],
  ])('renders %s of %s as short', (available, required, text) => {
    const { container } = render(<SalesOrderStockBadge available={available} required={required} />)
    const badge = container.querySelector('[data-stock-state]')
    expect(badge).toHaveAttribute('data-stock-state', 'short')
    expect(badge).toHaveClass('text-destructive')
    expect(badge).toHaveTextContent(text)
  })

  it('stays green while the quantity is covered', () => {
    const { container } = render(<SalesOrderStockBadge available={22} required={22} />)
    expect(container.querySelector('[data-stock-state]')).toHaveAttribute('data-stock-state', 'in-stock')
  })
})
