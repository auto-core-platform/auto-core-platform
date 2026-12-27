import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PriceMarginHint, priceMargin } from './PriceMarginHint'
import { deInventory } from '@/test/de-inventory'

afterEach(() => cleanup())

describe('priceMargin', () => {
  it('computes markup on cost and margin on retail', () => {
    expect(priceMargin('10', '20')).toEqual({ markup: 100, margin: 50, belowCost: false })
  })
  it('flags retail below cost, accepts comma decimals', () => {
    expect(priceMargin('10,00', '5')).toEqual({ markup: -50, margin: -100, belowCost: true })
  })
  it('has no margin for a zero retail price', () => {
    expect(priceMargin('10', '0')).toEqual({ markup: -100, margin: null, belowCost: true })
  })
  it.each([['', '5'], ['10', ''], ['0', '5'], ['abc', '5']])('is null for cost %j retail %j', (cost, retail) => {
    expect(priceMargin(cost, retail)).toBeNull()
  })
})

describe('PriceMarginHint', () => {
  it('shows the live figures without a warning when retail covers cost', () => {
    render(<PriceMarginHint costText="10" retailText="20" />)
    expect(screen.getByTestId('price-margin-hint')).toHaveTextContent('100')
    expect(screen.queryByText(deInventory.priceMargin.belowCost)).not.toBeInTheDocument()
  })
  it('warns when retail is below cost', () => {
    render(<PriceMarginHint costText="10" retailText="5" />)
    expect(screen.getByText(deInventory.priceMargin.belowCost)).toBeInTheDocument()
  })
  it('renders nothing for an empty form', () => {
    render(<PriceMarginHint costText="" retailText="" />)
    expect(screen.queryByTestId('price-margin-hint')).not.toBeInTheDocument()
  })
  it('names both margins when the stock average differs from the purchase price', () => {
    render(<PriceMarginHint costText="10" retailText="20" averageCost={25} />)
    const hint = screen.getByTestId('price-margin-hint')
    expect(hint).toHaveTextContent('EK:')
    expect(hint).toHaveTextContent('Ø:')
    expect(screen.getByText(deInventory.priceMargin.belowAverage)).toBeInTheDocument()
  })
  it('stays unchanged when the average equals the purchase price', () => {
    render(<PriceMarginHint costText="10" retailText="20" averageCost={10} />)
    expect(screen.getByTestId('price-margin-hint')).not.toHaveTextContent('Ø:')
  })
  it('shows the average figures while the purchase price is 0', () => {
    render(<PriceMarginHint costText="0" retailText="20" averageCost={25} />)
    expect(screen.getByTestId('price-margin-hint')).toHaveTextContent('Ø:')
  })
})
