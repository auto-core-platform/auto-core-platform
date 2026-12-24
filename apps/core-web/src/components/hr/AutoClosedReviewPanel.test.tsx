import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AutoClosedReviewPanel } from './AutoClosedReviewPanel'

registerGermanUiForTests()

const apiMocks = vi.hoisted(() => ({
  useHrAttendance: vi.fn(),
  useAccess: vi.fn(),
  mutate: vi.fn(),
  isPending: false,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))
vi.mock('@/api/hr', () => ({
  useHrAttendance: apiMocks.useHrAttendance,
  useConfirmAttendanceReview: () => ({ mutate: apiMocks.mutate, isPending: apiMocks.isPending }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: apiMocks.useAccess }))
vi.mock('sonner', () => ({ toast: { error: apiMocks.toastError, success: apiMocks.toastSuccess } }))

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
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.isPending = false
    apiMocks.useAccess.mockReturnValue(accessForRole('OWNER'))
  })
  afterEach(() => cleanup())

  const flagged = { ...base, id: 'a', occurredAt: '2026-12-04T22:59:00.000Z', needsReview: true }
  const renderPanel = () => render(
    <AutoClosedReviewPanel today='2026-12-06' timezone='Europe/Vienna' employeeNames={new Map([['emp-1', 'Sabine']])} onReview={vi.fn()} />,
  )

  it('AUT-3012 "Stimmt so" confirms the shift and reports success', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [flagged] })
    apiMocks.mutate.mockImplementation((_input, options) => options.onSuccess())
    renderPanel()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.review.confirm }))

    expect(apiMocks.mutate).toHaveBeenCalledWith({ eventId: 'a', payload: {} }, expect.anything())
    expect(apiMocks.toastSuccess).toHaveBeenCalledWith(deHr.clock.review.confirmed)
  })

  it('AUT-3012 a failed confirmation says so and keeps the shift listed', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [flagged] })
    apiMocks.mutate.mockImplementation((_input, options) => options.onError({}))
    renderPanel()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.review.confirm }))

    expect(apiMocks.toastError).toHaveBeenCalledWith(deHr.clock.review.confirmFailed)
    expect(screen.getByText(/Sabine · 2026-12-04/)).toBeInTheDocument()
  })

  it('AUT-3012 blocks a second click while the confirmation is saving', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [flagged] })
    apiMocks.isPending = true
    renderPanel()

    expect(screen.getByRole('button', { name: deHr.clock.review.confirm })).toBeDisabled()
  })

  it('AUT-3012 offers no "Stimmt so" without the punch permission', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [flagged] })
    apiMocks.useAccess.mockReturnValue(accessForRole('SALES'))
    renderPanel()

    expect(screen.queryByRole('button', { name: deHr.clock.review.confirm })).not.toBeInTheDocument()
  })

  it('AUT-3012 offers the same confirmation per shift in Cmd+K', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [flagged] })
    renderPanel()
    const palette = renderHook(() => useMountedPageActions())

    const [action] = palette.result.current.filter((item) => item.id === 'hrAttendance.confirmReview')
    expect(action.children?.map((child) => child.label)).toEqual(['Stimmt so: Sabine · 2026-12-04 · 23:59 · Automatisch beendet'])
    act(() => action.children?.[0].onSelect())

    expect(apiMocks.mutate).toHaveBeenCalledWith({ eventId: 'a', payload: {} }, expect.anything())
  })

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
    expect(onReview).toHaveBeenCalledWith('emp-1', '2026-12-04', 'a')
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

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.review.confirm }))
    expect(apiMocks.mutate).toHaveBeenCalledWith({ eventId: 'out', payload: {} }, expect.anything())
  })

  it('renders nothing when no shift needs review', () => {
    apiMocks.useHrAttendance.mockReturnValue({ data: [] })
    const { container } = render(
      <AutoClosedReviewPanel today='2026-12-06' timezone='Europe/Vienna' employeeNames={new Map()} onReview={vi.fn()} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
