import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReceiveInventoryStockDialog } from './ReceiveInventoryStockDialog'

const mutateAsync = vi.fn()

vi.mock('@/api/inventory', () => ({
  useInventoryItem: () => ({ data: undefined }),
  useUpdateInventoryItem: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReceiveInventoryStock: () => ({ mutateAsync, isPending: false }),
  useAdjustmentValuation: (_id: string, locationId: string) => ({
    data: locationId ? { unitCost: '17', valueSource: 'AVG', canOverrideValue: false } : undefined,
  }),
}))
vi.mock('@/api/margin-rules', () => ({
  usePriceJumpThreshold: () => ({ data: undefined }),
  useRetailSuggestion: () => ({ data: undefined }),
}))
vi.mock('@/api/locations', () => ({
  useLocations: () => ({ data: [{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }] }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

async function openAndPickBin() {
  render(
    <MemoryRouter>
      <ReceiveInventoryStockDialog itemId="item-1" open onOpenChange={vi.fn()} defaultQuantity="4" />
    </MemoryRouter>,
  )
  fireEvent.click(await screen.findByRole('combobox'))
  fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))
}

describe('ReceiveInventoryStockDialog (AUT-1473)', () => {
  beforeEach(() => mutateAsync.mockReset().mockResolvedValue(undefined))

  it('shows the automatic average as used value before booking', async () => {
    await openAndPickBin()
    const summary = await screen.findByTestId('receive-value-summary')
    expect(summary).toHaveTextContent(/17,00/)
    expect(summary).toHaveTextContent('Gleitender Durchschnitt')
    expect(summary).not.toHaveTextContent('((')
    expect(screen.getByLabelText(/Einstandspreis/)).toHaveAttribute('placeholder', '17,00')
    expect(summary).toHaveTextContent(/68,00/)
  })

  it('sends entered unit cost and reference', async () => {
    await openAndPickBin()
    fireEvent.change(screen.getByLabelText(/Einstandspreis/), { target: { value: '12,5' } })
    fireEvent.change(screen.getByLabelText(/Referenz/), { target: { value: 'LS-17' } })
    expect(screen.getByTestId('receive-value-summary')).toHaveTextContent(/50,00/)
    fireEvent.click(screen.getByRole('button', { name: 'Einbuchen' }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ locationId: 'bin-1', quantity: 4, unitCost: 12.5, reference: 'LS-17' }),
    )
  })

  it('omits optional fields when left empty', async () => {
    await openAndPickBin()
    fireEvent.click(screen.getByRole('button', { name: 'Einbuchen' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ locationId: 'bin-1', quantity: 4 }))
  })

  it.each(['-3', '1000001', '1,23456'])('rejects the invalid unit cost %s', async (value) => {
    await openAndPickBin()
    fireEvent.change(screen.getByLabelText(/Einstandspreis/), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Einbuchen' }))
    expect(mutateAsync).not.toHaveBeenCalled()
  })
})
