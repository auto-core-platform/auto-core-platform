import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AutoClosedReviewPanel } from './AutoClosedReviewPanel'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({ useHrAttendance: vi.fn() }))
vi.mock('@/api/hr', () => ({ useHrAttendance: apiMocks.useHrAttendance }))

const base = {
  employeeId: 'emp-1',
  type: 'CLOCK_OUT' as const,
  source: 'AUTO_SHIFT_CLOSE' as const,
  note: null,
  createdAt: '2026-12-04T22:59:00.000Z',
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
}

describe('AutoClosedReviewPanel', () => {
  afterEach(() => cleanup())

  it('lists unchecked auto-closed shifts and jumps to employee and day', () => {
    apiMocks.useHrAttendance.mockReturnValue({
      data: [
        { ...base, id: 'a', occurredAt: '2026-12-04T22:59:00.000Z', needsReview: true },
        { ...base, id: 'b', occurredAt: '2026-12-03T22:59:00.000Z', needsReview: false },
      ],
    })
    const onReview = vi.fn()
    render(
      <AutoClosedReviewPanel
        today='2026-12-06'
        timezone='Europe/Vienna'
        employeeNames={new Map([['emp-1', 'Sabine']])}
        onReview={onReview}
      />,
    )

    expect(screen.getByText('Schichten zum Prüfen (1)')).toBeInTheDocument()
    expect(screen.getByText(/Sabine · 2026-12-04 · 23:59 · Automatisch beendet$/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.clock.review.open }))
    expect(onReview).toHaveBeenCalledWith('emp-1', '2026-12-04')
  })

  it('AUT-3011: lists a self-ended long shift once, as long shift', () => {
    const long = { ...base, source: 'SELF' as const, needsReview: true }
    apiMocks.useHrAttendance.mockReturnValue({
      data: [
        { ...long, id: 'in', type: 'CLOCK_IN' as const, occurredAt: '2026-12-04T05:00:00.000Z' },
        { ...long, id: 'out', occurredAt: '2026-12-04T20:30:00.000Z' },
      ],
    })
    render(<AutoClosedReviewPanel today='2026-12-06' timezone='Europe/Vienna' employeeNames={new Map()} onReview={vi.fn()} />)

    expect(screen.getByText('Schichten zum Prüfen (1)')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText(/Lange Schicht \(15:30 h\)/)).toBeInTheDocument()
    expect(screen.queryByText(/Automatisch beendet/)).not.toBeInTheDocument()
  })

  it('renders nothing when no shift needs review', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [] })
    const { container } = render(
      <AutoClosedReviewPanel today='2026-12-06' timezone='Europe/Vienna' employeeNames={new Map()} onReview={vi.fn()} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
