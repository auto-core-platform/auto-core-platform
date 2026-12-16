import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderProgress, orderProgressIndex } from './OrderProgress'

registerGermanUiForTests()

afterEach(cleanup)

const LABELS = ['Angenommen', 'In Arbeit', 'Fertig', 'Abgerechnet']

/**
 * Mapping (AUT-2719): SCHEDULED = not checked in yet, so no step is reached and none is current.
 * INTAKE = Angenommen, IN_PROGRESS = In Arbeit, COMPLETED = Fertig, INVOICED = Abgerechnet. CANCELLED has no stepper.
 */
describe('orderProgressIndex', () => {
  it.each([
    ['SCHEDULED', -1],
    ['INTAKE', 0],
    ['IN_PROGRESS', 1],
    ['COMPLETED', 2],
    ['INVOICED', 3],
    ['CANCELLED', null],
  ])('maps %s to %s', (status, expected) => {
    expect(orderProgressIndex(status)).toBe(expected)
  })
})

describe('OrderProgress', () => {
  it.each([
    ['INTAKE', 0],
    ['IN_PROGRESS', 1],
    ['COMPLETED', 2],
    ['INVOICED', 3],
  ])('marks the current step for %s', (status, index) => {
    render(<OrderProgress status={status} />)
    const list = screen.getByRole('list', { name: 'Auftragsfortschritt' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(LABELS)
    items.forEach((item, i) => {
      if (i === index) expect(item).toHaveAttribute('aria-current', 'step')
      else expect(item).not.toHaveAttribute('aria-current')
      expect(item).toHaveAttribute('data-state', i === index ? 'current' : i < index ? 'done' : 'upcoming')
    })
  })

  it('shows all steps as upcoming before check-in (SCHEDULED)', () => {
    render(<OrderProgress status="SCHEDULED" />)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(4)
    items.forEach((item) => {
      expect(item).toHaveAttribute('data-state', 'upcoming')
      expect(item).not.toHaveAttribute('aria-current')
    })
  })

  it('renders no stepper for CANCELLED', () => {
    render(<OrderProgress status="CANCELLED" />)
    expect(screen.queryByTestId('order-progress')).not.toBeInTheDocument()
  })
})
