import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EstimateStateBadge, ESTIMATE_STATES } from './EstimateStateBadge'
import { deWorkshop } from '@/test/de-workshop'

afterEach(cleanup)

describe('EstimateStateBadge', () => {
  it.each(ESTIMATE_STATES)('shows the German label for %s', (state) => {
    render(<EstimateStateBadge state={state} orderId="o1" />)
    expect(screen.getByTestId('estimate-state-o1').textContent).toBe(deWorkshop.estimateState[state])
  })

  it('drops the KVA prefix in the short form', () => {
    render(<EstimateStateBadge state="PENDING" orderId="o1" short />)
    expect(screen.getByTestId('estimate-state-o1').textContent).toBe(deWorkshop.estimateState.short.PENDING)
  })

  it('renders nothing without an estimate', () => {
    render(<EstimateStateBadge state={null} orderId="o1" />)
    expect(screen.queryByTestId('estimate-state-o1')).toBeNull()
  })
})
