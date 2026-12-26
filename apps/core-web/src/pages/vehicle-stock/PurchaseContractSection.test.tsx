import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PurchaseContractState } from '@/api/vehicle-purchase-contract'
import type { VehiclePurchase } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { PurchaseContractSection } from './PurchaseContractSection'
import { useContractDeclarations } from './use-contract-declarations'

const texts = deVehicleStock.purchaseContract
const mocks = vi.hoisted(() => ({
  query: { data: undefined as unknown, isError: false, refetch: vi.fn() },
  mutateAsync: vi.fn(),
  download: vi.fn(),
  upload: vi.fn(),
  save: vi.fn(),
  downloadSigned: vi.fn(),
  permissions: new Set<string>(),
  toastError: vi.fn(),
}))

vi.mock('@/api/vehicle-purchase-contract', () => ({
  usePurchaseContract: () => mocks.query,
  useCreatePurchaseContract: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  downloadPurchaseContract: mocks.download,
  useUploadSignedPurchaseContract: () => ({ mutateAsync: mocks.upload, isPending: false }),
  downloadSignedPurchaseContract: mocks.downloadSigned,
  useSavePurchaseContractDetails: () => ({ mutateAsync: mocks.save }),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({ permissions: mocks.permissions }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError } }))

const state = (over: Partial<PurchaseContractState> = {}, details: Partial<PurchaseContractState['details']> = {}) =>
  ({
    details: {
      payment_way: null,
      loan_open: null,
      loan_bank: null,
      loan_amount: null,
      known_accidents: null,
      known_defects: null,
      key_count: null,
      handed_over_documents: null,
      ...details,
    },
    versions: [],
    up_to_date: false,
    signed_copy: null,
    ...over,
  }) satisfies PurchaseContractState

const answered = { payment_way: 'CASH' as const, loan_open: false, key_count: 2 }

const purchase = (over: Partial<VehiclePurchase> = {}) =>
  ({ id: 'p1', purchase_number: 'VP-1', status: 'DRAFT', acquisition_kind: 'DIRECT', mileage: 1000, ...over }) as VehiclePurchase

const settle = vi.fn()
function Section({ value }: { value: VehiclePurchase }) {
  const declarations = useContractDeclarations(value)
  return <PurchaseContractSection purchase={value} settle={settle} declarations={declarations} />
}
const renderSection = (value = purchase()) => render(<Section value={value} />)
const createButton = () => screen.getByRole('button', { name: texts.create })

describe('PurchaseContractSection (AUT-4509)', () => {
  beforeEach(() => {
    mocks.query = { data: state(), isError: false, refetch: vi.fn() }
    mocks.mutateAsync.mockReset().mockResolvedValue({})
    mocks.download.mockReset().mockResolvedValue(undefined)
    mocks.upload.mockReset().mockResolvedValue({})
    mocks.downloadSigned.mockReset().mockResolvedValue(undefined)
    mocks.toastError.mockReset()
    mocks.permissions = new Set(['vehicle_purchase.read', 'vehicle_purchase.update'])
    settle.mockReset().mockResolvedValue(true)
  })

  it('shows the empty state and names the first missing answer under the disabled button', () => {
    renderSection()

    expect(screen.getByText(texts.empty)).toBeVisible()
    expect(createButton()).toBeDisabled()
    expect(createButton()).toHaveAccessibleDescription(texts.missing.paymentWay)
  })

  it('asks for lender and amount of an open loan', () => {
    mocks.query.data = state({}, { ...answered, loan_open: true })
    renderSection()

    expect(createButton()).toHaveAccessibleDescription(texts.missing.loanDetails)
    fireEvent.change(screen.getByRole('textbox', { name: `${texts.loanBank} *` }), { target: { value: 'Beispielbank' } })
    fireEvent.change(screen.getByRole('textbox', { name: `${texts.loanAmount} *` }), { target: { value: '4200' } })

    expect(createButton()).toBeEnabled()
  })

  it('stores the purchase form first, then saves the declarations and creates the contract', async () => {
    mocks.query.data = state({}, answered)
    renderSection()
    fireEvent.change(screen.getByRole('textbox', { name: texts.accidents }), { target: { value: ' Heck 2023 ' } })
    fireEvent.click(createButton())

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        payment_way: 'CASH',
        loan_open: false,
        loan_bank: null,
        loan_amount: null,
        known_accidents: 'Heck 2023',
        known_defects: null,
        key_count: 2,
        handed_over_documents: null,
      }),
    )
    expect(settle).toHaveBeenCalled()
  })

  it('creates nothing when the purchase form cannot be stored', async () => {
    settle.mockResolvedValue(false)
    mocks.query.data = state({}, answered)
    renderSection()
    fireEvent.click(createButton())

    await waitFor(() => expect(settle).toHaveBeenCalled())
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('reports a refused contract', async () => {
    mocks.mutateAsync.mockRejectedValue(new Error('refused'))
    mocks.query.data = state({}, answered)
    renderSection()
    fireEvent.click(createButton())

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
  })

  it('lists every version, says that the purchase changed and downloads an old one', async () => {
    const versions = [2, 1].map((version) => ({ version, text_version: 'v1', created_at: '2026-01-02T10:00:00.000Z' }))
    mocks.query.data = state({ versions, up_to_date: false }, answered)
    renderSection()

    expect(screen.getByText(texts.outdated.replace('{{version}}', '2'))).toBeVisible()
    const downloads = screen.getAllByRole('button', { name: texts.download })
    expect(downloads).toHaveLength(2)
    fireEvent.click(downloads[1])

    await waitFor(() => expect(mocks.download).toHaveBeenCalledWith('p1', 1, 'ankaufvertrag-VP-1-v1.pdf'))
  })

  it('offers a retry when the contract cannot be loaded', () => {
    mocks.query = { data: undefined, isError: true, refetch: vi.fn() }
    renderSection()

    expect(screen.getByRole('alert')).toHaveTextContent(texts.loadFailed)
    fireEvent.click(screen.getByRole('button', { name: texts.retry }))
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
  })

  it('is read-only without the right to change the purchase', () => {
    mocks.permissions = new Set(['vehicle_purchase.read'])
    renderSection()

    expect(screen.queryByRole('button', { name: texts.create })).toBeNull()
    expect(screen.getByRole('combobox', { name: `${texts.paymentWay} *` })).toBeDisabled()
  })

  it('uploads the signed copy of a purchase that is not received yet', async () => {
    renderSection()
    expect(screen.getByText(texts.signed.none)).toBeVisible()
    expect(screen.queryByRole('button', { name: texts.signed.download })).toBeNull()

    const file = new File(['%PDF'], 'unterschrieben.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText(texts.signed.file), { target: { files: [file] } })

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith(file))
  })

  it('reports a refused signed copy', async () => {
    mocks.upload.mockRejectedValue(new Error('refused'))
    renderSection()
    fireEvent.change(screen.getByLabelText(texts.signed.file), {
      target: { files: [new File(['x'], 'x.txt')] },
    })

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
  })

  it('names the stored copy and downloads it, also without the right to change the purchase', async () => {
    mocks.permissions = new Set(['vehicle_purchase.read'])
    mocks.query.data = state({
      signed_copy: {
        filename: 'unterschrieben.pdf',
        contentType: 'application/pdf',
        sizeBytes: 4,
        uploadedAt: new Date().toISOString(),
      },
    })
    renderSection()

    expect(screen.queryByRole('button', { name: texts.signed.upload })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: texts.signed.download }))

    await waitFor(() => expect(mocks.downloadSigned).toHaveBeenCalledWith('p1', 'unterschrieben.pdf'))
  })

  it.each(['TRADE_IN', 'OPENING_BALANCE'] as const)('shows nothing for a %s purchase', (acquisition_kind) => {
    renderSection(purchase({ acquisition_kind }))

    expect(screen.queryByTestId('purchase-contract')).toBeNull()
  })
})
