import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { approvedShare, BudgetFrame, type BudgetFrameProps } from './BudgetFrame'

afterEach(cleanup)

const BASE: BudgetFrameProps = {
  title: 'Kostenrahmen',
  approvedLabel: 'Freigegeben',
  currentLabel: 'Aktuell',
  differenceLabel: 'Differenz',
  emptyText: 'Noch nichts freigegeben',
  note: 'Alle Beträge brutto.',
  testId: 'bf',
  values: {
    approved: { text: '216,00 €', amount: 216 },
    current: { text: '270,00 €', amount: 270 },
    differenceText: '+54,00 €',
    differenceDetail: '+25,0 %',
  },
}

describe('approvedShare', () => {
  it('is the approved part of the current amount, clamped to 0..1', () => {
    expect(approvedShare(216, 270)).toBeCloseTo(0.8)
    expect(approvedShare(300, 270)).toBe(1)
    expect(approvedShare(-5, 270)).toBe(0)
  })
  it('is full without a current amount', () => {
    expect(approvedShare(100, 0)).toBe(1)
  })
})

describe('BudgetFrame', () => {
  it('shows the three tiles, the bar and the note', () => {
    render(<BudgetFrame {...BASE} />)
    expect(screen.getByRole('heading', { name: 'Kostenrahmen' })).toBeInTheDocument()
    expect(screen.getByTestId('bf-approved')).toHaveTextContent('216,00 €')
    expect(screen.getByTestId('bf-current')).toHaveTextContent('270,00 €')
    expect(screen.getByTestId('bf-difference')).toHaveTextContent('+54,00 €')
    expect(screen.getByText('+25,0 %')).toBeInTheDocument()
    expect(screen.getByTestId('bf-bar')).toHaveAttribute('data-share', '0.800')
    expect(screen.getByText('Alle Beträge brutto.')).toBeInTheDocument()
  })

  it('is neutral by default and marks only the difference and the bar remainder as warning', () => {
    const { rerender } = render(<BudgetFrame {...BASE} />)
    expect(screen.getByTestId('bf-difference')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('bf-bar')).not.toHaveClass('bg-warning')
    rerender(<BudgetFrame {...BASE} tone="warning" />)
    expect(screen.getByTestId('bf-difference')).toHaveAttribute('data-tone', 'warning')
    expect(screen.getByTestId('bf-difference')).toHaveClass('text-warning')
    expect(screen.getByTestId('bf-bar')).toHaveClass('bg-warning')
    expect(screen.getByTestId('bf-approved')).not.toHaveAttribute('data-tone')
  })

  it('shows only the empty text without values', () => {
    render(<BudgetFrame {...BASE} values={null} />)
    expect(screen.getByTestId('bf-none')).toHaveTextContent('Noch nichts freigegeben')
    expect(screen.queryByTestId('bf')).toBeNull()
  })

  it('switches the tiles to three columns by container width', () => {
    render(<BudgetFrame {...BASE} />)
    expect(screen.getByTestId('bf')).toHaveClass('@container/budget')
    expect(screen.getByTestId('bf-approved').closest('dl')!.className).toContain('@min-[26rem]/budget:grid-cols-3')
  })
})
