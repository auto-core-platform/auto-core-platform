import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TyreSet } from '@/api/tyre-storage'
import { registerGermanUiForTests } from '@/test/german-ui'

import { TyreStorageFeeDialog } from './TyreStorageFeeDialog'

vi.mock('@/api/tyre-storage', () => ({
  useTyreStorageSettings: () => ({ data: { storageFeeCents: 3900 } }),
  useBillTyreStorageFee: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrderVatRates: (orderId: string | undefined) => ({ data: orderId ? { FEE: '20.00' } : undefined }),
}))
vi.mock('@/components/workshop/WorkshopOrderPicker', () => ({
  WorkshopOrderPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('order-1')}>Auftrag wählen</button>
  ),
}))

registerGermanUiForTests()

describe('TyreStorageFeeDialog (AUT-4195)', () => {
  afterEach(cleanup)

  it('names the net fee, and gross and net once an order is chosen', () => {
    render(
      <MemoryRouter>
        <TyreStorageFeeDialog tyreSet={{ id: 'set-1', label: 'Winter', number: 'TS-1' } as TyreSet} onClose={vi.fn()} />
      </MemoryRouter>,
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(/TS-1 · €\s39,00 netto/)
    fireEvent.click(screen.getByRole('button', { name: 'Auftrag wählen' }))
    expect(dialog).toHaveTextContent(/TS-1 · €\s46,80 inkl\. MwSt\. \(€\s39,00 netto\)/)
  })
})
