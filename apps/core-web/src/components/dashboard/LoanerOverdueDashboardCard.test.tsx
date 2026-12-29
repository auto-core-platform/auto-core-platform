import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as loanerApi from '@/api/loaner-vehicles'
import { LoanerOverdueDashboardCard } from './LoanerOverdueDashboardCard'

vi.mock('@/api/loaner-vehicles')

function renderCard(result: object) {
  vi.mocked(loanerApi.useOverdueLoanerBookings).mockReturnValue(
    result as unknown as ReturnType<typeof loanerApi.useOverdueLoanerBookings>,
  )
  return render(
    <MemoryRouter>
      <LoanerOverdueDashboardCard />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('LoanerOverdueDashboardCard (AUT-3999)', () => {
  it('shows the number of overdue loaners and links to the loaner page', () => {
    renderCard({ data: { data: [{}, {}] }, isError: false })
    expect(screen.getByText('2')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Überfällige Ersatzwagen' }).getAttribute('href')).toBe(
      '/workshop/loaner-vehicles',
    )
  })

  it('shows no card when nothing is overdue (empty state)', () => {
    const { container } = renderCard({ data: { data: [] }, isError: false })
    expect(container.textContent).toBe('')
  })

  it('offers a retry when the number cannot be loaded (error state)', () => {
    const refetch = vi.fn()
    renderCard({ data: undefined, isError: true, refetch })
    fireEvent.click(screen.getByRole('button'))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
