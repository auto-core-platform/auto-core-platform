import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PickerlFigure, VehicleSalePickerlNotice } from './VehiclePickerlStatus'

const state = vi.hoisted(() => ({ capability: true }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: undefined, isPending: false }),
  selectEffectiveCapabilities: () => ({ pickerl57a: state.capability }),
}))

function show(due_month: string | null, status: string) {
  const due = { due_month, status }
  return render(<><PickerlFigure due={due} /><VehicleSalePickerlNotice due={due} /></>)
}

afterEach(() => {
  cleanup()
  state.capability = true
})

describe('Pickerl on stock and sale (AUT-3604)', () => {
  it('WHEN the sticker is valid THEN detail and sale show "Pickerl bis 05/2027" without a warning', () => {
    show('2027-05', 'OK')
    expect(screen.getByTestId('stock-figure-pickerl')).toHaveTextContent('Pickerl bis05/2027')
    expect(screen.getByTestId('sale-pickerl')).toHaveTextContent('Pickerl bis: 05/2027')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('WHEN the sticker is expired THEN the detail marks it red and the sale warns without blocking', () => {
    show('2025-02', 'OVERDUE')
    expect(screen.getByText('02/2025 – abgelaufen')).toHaveClass('text-destructive')
    expect(screen.getByRole('alert')).toHaveTextContent('Pickerl abgelaufen (bis 02/2025)')
  })

  it('WHEN the due month is still inside the tolerance THEN it is not called expired', () => {
    show('2026-11', 'IN_GRACE')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('WHEN the date is a German HU/AU THEN no §57a figure or hint shows it (AUT-4309)', () => {
    const due = { due_month: '2025-02', status: 'OVERDUE', rule_id: 'de-hu-au' }
    const { container } = render(<><PickerlFigure due={due} /><VehicleSalePickerlNotice due={due} /></>)
    expect(container).toBeEmptyDOMElement()
  })

  it('WHEN nothing is known THEN it says so', () => {
    show(null, 'UNKNOWN')
    expect(screen.getByTestId('stock-figure-pickerl')).toHaveTextContent('Unbekannt')
    expect(screen.getByTestId('sale-pickerl')).toHaveTextContent('Unbekannt')
  })

  it('WHEN §57a does not apply or no state is delivered THEN nothing is shown', () => {
    state.capability = false
    expect(show('2025-02', 'OVERDUE').container).toBeEmptyDOMElement()
    cleanup()
    state.capability = true
    const { container } = render(<><PickerlFigure due={undefined} /><VehicleSalePickerlNotice due={undefined} /></>)
    expect(container).toBeEmptyDOMElement()
  })
})
