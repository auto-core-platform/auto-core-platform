import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deVehicleStock } from '@/test/de-vehicleStock'
import { PurchaseReversalPanel } from './PurchaseReversalPanel'

const reverse = vi.hoisted(() => vi.fn())
const status = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/access', () => ({ can: () => true }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/features/actions/use-current-record-actions', () => ({ usePublishCurrentRecordActions: vi.fn() }))
vi.mock('@/features/actions/RegistryActionButton', () => ({
  RegistryActionButton: ({ runContext }: { runContext: { openDialog: () => void } }) => (
    <button type="button" onClick={runContext.openDialog}>open</button>
  ),
}))
vi.mock('@/api/vehicle-stock', () => ({
  useVehiclePurchaseReversal: () => ({ data: status.value, isError: false }),
  useReverseVehiclePurchase: () => ({ mutateAsync: reverse, isPending: false }),
  useCreateVehiclePurchase: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const texts = deVehicleStock.purchase.reversal

async function cancelPurchase() {
  render(
    <MemoryRouter>
      <PurchaseReversalPanel purchaseId="p1" purchase={{ status: 'RECEIVED' }} draft={null} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'open' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } })
  fireEvent.click(screen.getByRole('button', { name: texts.confirm }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.done))
}

describe('PurchaseReversalPanel plate hint (AUT-4446)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    status.value = { eligible: true, blockedCode: null }
  })

  it('warns when another car has the previous plate by now', async () => {
    reverse.mockResolvedValue({ plateNotRestored: 'W 4446 AB' })

    await cancelPurchase()

    expect(toast.warning).toHaveBeenCalledWith(texts.plateNotRestored.replace('{{plate}}', 'W 4446 AB'))
  })

  it('shows no plate hint when the plate came back', async () => {
    reverse.mockResolvedValue({})

    await cancelPurchase()

    expect(toast.warning).not.toHaveBeenCalled()
  })
})

describe('PurchaseReversalPanel with a supplier bill (AUT-4881)', () => {
  it('says that the bill has to be cancelled first', () => {
    status.value = { eligible: false, blockedCode: 'VEHICLE_PURCHASE_REVERSAL_SUPPLIER_BILL' }

    render(
      <MemoryRouter>
        <PurchaseReversalPanel purchaseId="p1" purchase={{ status: 'RECEIVED' }} draft={null} />
      </MemoryRouter>,
    )

    expect(screen.getByText(texts.blocked.supplierBill)).toBeInTheDocument()
  })
})

describe('PurchaseReversalPanel with a paid bank (AUT-4601)', () => {
  it('names the payment that has to come back first', () => {
    status.value = {
      eligible: false,
      blockedCode: 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID',
      bankPayment: { bank: 'Testbank', amount: '9000.00', paidOn: '2031-02-01' },
    }

    render(
      <MemoryRouter>
        <PurchaseReversalPanel purchaseId="p1" purchase={{ status: 'RECEIVED' }} draft={null} />
      </MemoryRouter>,
    )

    expect(screen.getByText(/Testbank.*9\.000,00.*01\.02\.2031/)).toBeInTheDocument()
  })
})
