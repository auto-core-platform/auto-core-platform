import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { fetchJsonWithAuth } from '@/api/api-error'
import { LoanerContactDialog } from './LoanerContactDialog'

vi.mock('@/api/api-error', async (original) => ({
  ...(await original<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const booking = { id: 'b1', customerId: 'c1', customer: { firstName: 'Georg', lastName: 'Reiter' } } as unknown as LoanerBooking

function renderDialog(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoanerContactDialog booking={booking} onClose={onClose} />
    </QueryClientProvider>,
  )
  return onClose
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('LoanerContactDialog (AUT-3999)', () => {
  it('sends the note and closes', async () => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue(booking)
    const onClose = renderDialog()
    fireEvent.change(screen.getByLabelText('Vereinbart (optional)'), { target: { value: 'kommt um 16 Uhr' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(fetchJsonWithAuth).toHaveBeenCalledWith(
      '/api/workshop/loaner-bookings/b1/contact',
      expect.any(String),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ note: 'kommt um 16 Uhr' }) }),
    )
    expect(toast.success).toHaveBeenCalledWith('Anruf vermerkt')
  })

  it('stays open and reports a failed save', async () => {
    vi.mocked(fetchJsonWithAuth).mockRejectedValue(new Error('boom'))
    const onClose = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onClose).not.toHaveBeenCalled()
  })
})
