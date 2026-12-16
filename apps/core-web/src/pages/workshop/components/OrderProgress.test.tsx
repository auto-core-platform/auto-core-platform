import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderProgress, orderProgressIndex } from './OrderProgress'

registerGermanUiForTests()

afterEach(cleanup)

/** Same words as the status badge (enums `status.*`). */
const LABELS = ['Geplant', 'Annahme', 'In Bearbeitung', 'Abgeschlossen', 'Verrechnet']

/** Mapping (AUT-2719): one step per status of the path; CANCELLED and unknown statuses show no stepper. */
describe('orderProgressIndex', () => {
  it.each([
    ['SCHEDULED', 0],
    ['INTAKE', 1],
    ['IN_PROGRESS', 2],
    ['COMPLETED', 3],
    ['INVOICED', 4],
    ['CANCELLED', null],
    ['SOMETHING_NEW', null],
  ])('maps %s to %s', (status, expected) => {
    expect(orderProgressIndex(status)).toBe(expected)
  })
})

describe('OrderProgress', () => {
  it.each([
    ['SCHEDULED', 0],
    ['INTAKE', 1],
    ['IN_PROGRESS', 2],
    ['COMPLETED', 3],
    ['INVOICED', 4],
  ])('marks the current step for %s with the status badge label', (status, index) => {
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

  it('renders no stepper for CANCELLED', () => {
    render(<OrderProgress status="CANCELLED" />)
    expect(screen.queryByTestId('order-progress')).not.toBeInTheDocument()
  })
})
