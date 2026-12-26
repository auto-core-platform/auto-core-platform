import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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
let stockReturns: { data?: unknown; isError: boolean } = { isError: false }
vi.mock('@/api/useCreditNotes', () => ({
  creditNoteKeys: { stockReturnsAll: () => ['credit-notes', 'stock-returns'] },
  useCreditNoteStockReturns: () => stockReturns,
}))

async function openAndPickBin(creditNoteId?: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReceiveInventoryStockDialog itemId="item-1" open onOpenChange={vi.fn()} defaultQuantity="4" creditNoteId={creditNoteId} />
      </MemoryRouter>
    </QueryClientProvider>,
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

describe('ReceiveInventoryStockDialog unit cost warning (AUT-3127)', () => {
  beforeEach(() => mutateAsync.mockReset().mockResolvedValue(undefined))

  const typeCost = async (value: string) => {
    await openAndPickBin()
    fireEvent.change(screen.getByLabelText(/Einstandspreis/), { target: { value } })
  }

  it('warns about a price far above the average and still books it', async () => {
    await typeCost('170')
    expect(screen.getByRole('status')).toHaveTextContent(/Einstandspreis ist 10-mal so hoch wie bisher \(.*17,00.*\)/)
    expect(screen.getByLabelText(/Einstandspreis/)).toHaveAccessibleDescription(/10-mal/)
    fireEvent.click(screen.getByRole('button', { name: 'Einbuchen' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ locationId: 'bin-1', quantity: 4, unitCost: 170 }))
  })

  it('warns about a price far below the average', async () => {
    await typeCost('1,7')
    expect(screen.getByRole('status')).toHaveTextContent('viel niedriger als bisher')
  })

  it.each(['', '17', '30', '9'])('shows no warning for the price "%s"', async (value) => {
    await typeCost(value)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('ReceiveInventoryStockDialog customer return (AUT-2949)', () => {
  beforeEach(() => mutateAsync.mockReset().mockResolvedValue(undefined))

  const open = (remainingQuantity: string) => {
    stockReturns = {
      isError: false,
      data: { creditNumber: 'CN-2026-0026', lines: [{ itemId: 'item-1', remainingQuantity }] },
    }
    return openAndPickBin('cn-1')
  }
  const submit = () => screen.getByRole('button', { name: 'Einbuchen' })

  it('references the credit note read-only and sends its id', async () => {
    await open('4')
    const reference = screen.getByLabelText(/Referenz/)
    expect(reference).toHaveValue('CN-2026-0026')
    expect(reference).toHaveAttribute('readonly')
    fireEvent.click(submit())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ locationId: 'bin-1', quantity: 4, creditNoteId: 'cn-1' }))
  })

  it('sends a double click only once', async () => {
    mutateAsync.mockReturnValueOnce(new Promise(() => undefined))
    await open('4')
    fireEvent.click(submit())
    fireEvent.click(submit())
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['2', 'Höchstens 2 offen'],
    ['0', 'Bereits vollständig eingebucht'],
  ])('blocks booking when %s is left open', async (remaining, reason) => {
    await open(remaining)
    expect(submit()).toBeDisabled()
    expect(screen.getByText(reason)).toBeInTheDocument()
  })

  it.each([
    [false, 'Gutschrift wird geladen'],
    [true, 'Gutschrift nicht geladen'],
  ])('blocks booking without the credit note state (error: %s)', async (isError, reason) => {
    stockReturns = { isError }
    await openAndPickBin('cn-1')
    expect(submit()).toBeDisabled()
    expect(screen.getByText(reason)).toBeInTheDocument()
  })
})
