import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'

vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerLastOdometer: () => ({ data: undefined }),
  useLoanerVehicleDamages: () => ({ data: { data: [] } }),
  useHandOverLoanerBooking: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const booking = { id: 'b1', loanerVehicleId: 'lv1', plannedFrom: new Date().toISOString() }

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoanerHandOverDialog booking={booking} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('LoanerHandOverDialog field errors', () => {
  it('drops "Kilometerstand fehlt" and "Tankfüllung fehlt" as soon as the fields are filled', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
    expect(screen.getByText('Kilometerstand fehlt')).toBeInTheDocument()
    expect(screen.getByText('Tankfüllung fehlt')).toBeInTheDocument()

    fireEvent.change(document.getElementById('handover-odometer') as HTMLInputElement, { target: { value: '12000' } })
    expect(screen.queryByText('Kilometerstand fehlt')).toBeNull()
    expect(screen.getByText('Tankfüllung fehlt')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('radio')[0])
    expect(screen.queryByText('Tankfüllung fehlt')).toBeNull()
  })
})
