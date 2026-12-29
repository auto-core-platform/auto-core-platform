import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { BudgetFrame, type BudgetFrameProps } from './BudgetFrame'

afterEach(cleanup)

const BASE: BudgetFrameProps = {
  title: 'Kostenrahmen',
  approvedLabel: 'Freigegeben',
  currentLabel: 'Aktuell',
  differenceLabel: 'Differenz',
  testId: 'bf',
  values: {
    approved: '216,00 €',
    current: '270,00 €',
    differenceText: '+54,00 €',
    differenceDetail: '+25,0 %',
  },
}

describe('BudgetFrame', () => {
  it('names approved, current and the difference with its share', () => {
    render(<BudgetFrame {...BASE} />)
    expect(screen.getByLabelText('Kostenrahmen')).toBe(screen.getByTestId('bf'))
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Freigegeben', 'Aktuell', 'Differenz'])
    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual(['216,00 €', '270,00 €', '+54,00 € (+25,0 %)'])
  })

  it('shows the difference alone when its share is unknown', () => {
    render(<BudgetFrame {...BASE} values={{ ...BASE.values, differenceDetail: undefined }} />)
    expect(screen.getByTestId('bf-difference')).toHaveTextContent(/^\+54,00 €$/)
  })

  it('is neutral by default and marks only the difference as warning', () => {
    const { rerender } = render(<BudgetFrame {...BASE} />)
    expect(screen.getByTestId('bf-difference')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('bf-difference')).not.toHaveClass('text-warning')
    rerender(<BudgetFrame {...BASE} tone="warning" />)
    expect(screen.getByTestId('bf-difference')).toHaveAttribute('data-tone', 'warning')
    expect(screen.getByTestId('bf-difference')).toHaveClass('text-warning')
    expect(screen.getByTestId('bf-approved')).not.toHaveAttribute('data-tone')
    expect(screen.getByTestId('bf-current')).not.toHaveClass('text-warning')
  })
})
