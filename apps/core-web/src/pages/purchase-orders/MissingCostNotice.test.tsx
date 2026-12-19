import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { countMissingCost, MissingCostNotice } from './MissingCostNotice'

registerGermanUiForTests()

describe('MissingCostNotice (AUT-2327)', () => {
  afterEach(cleanup)

  it('counts only lines without a purchase price, a price of 0 is a price', () => {
    expect(countMissingCost([{ unit_cost: null }, { unit_cost: '0.00' }, { unit_cost: '5.00' }])).toBe(1)
  })

  it('says stock stays unvalued when receiving unpriced lines', () => {
    render(<MissingCostNotice items={[{ unit_cost: null }, { unit_cost: null }]} context="receive" />)
    expect(screen.getByTestId('po-missing-cost-receive')).toHaveTextContent('2 Positionen ohne EK')
  })

  it('warns next to the mark-as-sent action with its own test id', () => {
    render(<MissingCostNotice items={[{ unit_cost: null }]} context="markSent" />)
    expect(screen.getByTestId('po-missing-cost-markSent')).toHaveTextContent('1 Position ohne EK')
  })

  it('renders nothing when all lines are priced', () => {
    render(<MissingCostNotice items={[{ unit_cost: '1.00' }]} context="receive" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
