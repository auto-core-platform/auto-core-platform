import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { LoanerTodayCard } from './LoanerTodayCard'

vi.mock('@/features/actions/RegistryActionButton', () => ({
  RegistryActionByIdButton: ({ label }: { label: string }) => <button type='button'>{label}</button>,
}))

// Local time on purpose: "today" is the calendar day of the user.
const NOW = new Date(2026, 11, 6, 9, 0)
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString()

function booking(id: string, status: 'RESERVED' | 'HANDED_OVER', from: string, to: string, extra: object = {}) {
  return {
    id,
    status,
    customerId: `c-${id}`,
    workshopOrderId: null,
    plannedFrom: from,
    plannedTo: to,
    notes: null,
    customer: { id: `c-${id}`, firstName: 'Kunde', lastName: id, companyName: null, phone: '+43 664 111' },
    loanerVehicle: { id: 'l1', siteId: 's1', displayName: 'Ersatz 1', vehicle: { make: 'VW', model: 'Polo', year: 2020, plate: `W-${id}`, vin: null } },
    ...extra,
  } as unknown as LoanerBooking
}

const state = (data: LoanerBooking[] | undefined, extra: object = {}) => ({
  data: data ? { data } : undefined,
  isError: false,
  isPending: false,
  ...extra,
})

function renderCard(props: Partial<Parameters<typeof LoanerTodayCard>[0]> = {}) {
  return render(
    <MemoryRouter>
      <LoanerTodayCard
        overdue={state([])}
        notPickedUp={state([])}
        current={state([])}
        buttonProps={() => ({}) as never}
        now={NOW}
        {...props}
      />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('LoanerTodayCard (AUT-3999)', () => {
  it('lists overdue, not picked up, due back and hand-out rows with car, plate, customer and phone', () => {
    const overdue = booking('OVER', 'HANDED_OVER', at(1, 8), at(5, 16))
    const missed = booking('MISS', 'RESERVED', at(5, 8), at(8, 16))
    const back = booking('BACK', 'HANDED_OVER', at(4, 8), at(6, 16))
    const out = booking('OUT', 'RESERVED', at(6, 14), at(8, 16))
    const later = booking('LATER', 'RESERVED', at(7, 8), at(9, 16))
    renderCard({
      overdue: state([overdue]),
      notPickedUp: state([missed]),
      current: state([overdue, missed, back, out, later]),
    })

    expect(screen.getByText('Heute zu tun')).toBeTruthy()
    for (const [testId, id] of [
      ['loaner-overdue-row', 'OVER'],
      ['loaner-not-picked-up-row', 'MISS'],
      ['loaner-return-today-row', 'BACK'],
      ['loaner-hand-out-today-row', 'OUT'],
    ]) {
      const row = screen.getByTestId(testId!)
      expect(within(row).getByText(`W-${id} · VW Polo`)).toBeTruthy()
      expect(within(row).getByTestId('customer-name-link').textContent).toContain(id)
      expect(within(row).getByText('+43 664 111').getAttribute('href')).toBe('tel:+43 664 111')
    }
    expect(screen.queryByText('W-LATER · VW Polo')).toBeNull()
    expect(within(screen.getByTestId('loaner-hand-out-today-row')).getByRole('button', { name: 'Übergabe' })).toBeTruthy()
    expect(within(screen.getByTestId('loaner-return-today-row')).getByRole('button', { name: 'Rückgabe' })).toBeTruthy()
  })

  it('shows when and by whom the customer was called, with what was agreed', () => {
    const called = booking('OVER', 'HANDED_OVER', at(1, 8), at(5, 16), {
      contact: { at: at(6, 8), by: 'Anna Berger', note: 'kommt um 16 Uhr' },
    })
    renderCard({ overdue: state([called]) })
    const line = screen.getByTestId('loaner-contact-OVER')
    expect(line.textContent).toMatch(/Angerufen .*06\.12\.2026.* · Anna Berger: kommt um 16 Uhr/)
  })

  it('says that nothing is open (empty state)', () => {
    renderCard()
    expect(screen.getByTestId('loaner-today').textContent).toBe('Heute zu tunHeute nichts offen.')
  })

  it('says that the list is incomplete when a request fails (error state)', () => {
    renderCard({ overdue: state(undefined, { isError: true }) })
    expect(screen.getByRole('alert').textContent).toBe('Liste konnte nicht vollständig geladen werden.')
    expect(screen.queryByText('Heute nichts offen.')).toBeNull()
  })

  it('does not claim "nothing open" while loading', () => {
    const { container } = renderCard({ current: state(undefined, { isPending: true }) })
    expect(container.textContent).toBe('')
  })
})
