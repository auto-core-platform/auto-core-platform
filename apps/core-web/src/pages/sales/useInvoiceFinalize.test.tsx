import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as salesApi from '@/api/sales'
import { deSales } from '@/test/de-sales'
import type { useInvoiceDraftAutosave } from './useInvoiceDraftAutosave'
import { useInvoiceFinalize } from './useInvoiceFinalize'

const mockNavigate = vi.fn()

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})
vi.mock('@/api/sales')
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

type Autosave = ReturnType<typeof useInvoiceDraftAutosave>
type FinalizeMutation = ReturnType<typeof salesApi.useFinalizeInvoice>
type UpdateMutation = ReturnType<typeof salesApi.useUpdateInvoice>

const autosaveWith = (overrides: Partial<Autosave> = {}): Autosave =>
  ({
    saveStatus: 'idle',
    clearPendingSave: vi.fn(),
    abortInFlightSave: vi.fn(),
    ...overrides,
  }) as unknown as Autosave

const mockFinalize = (mutateAsync: ReturnType<typeof vi.fn>, isPending = false) =>
  vi.mocked(salesApi.useFinalizeInvoice).mockReturnValue({
    mutateAsync,
    isPending,
  } as unknown as FinalizeMutation)

const renderFinalize = ({
  customer = { id: 'cust-1' },
  autosave = autosaveWith(),
  updateMutateAsync = vi.fn(),
  confirmUnusualDates,
}: {
  confirmUnusualDates?: boolean
  customer?: { id: string } | null
  autosave?: Autosave
  updateMutateAsync?: ReturnType<typeof vi.fn>
} = {}) => {
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return renderHook(
    () =>
      useInvoiceFinalize({
        invoiceId: 'inv-1',
        customer,
        autosave,
        buildPayload: () => ({ customerId: 'cust-1', items: [], notes: undefined }),
        updateInvoiceMutation: { mutateAsync: updateMutateAsync } as unknown as UpdateMutation,
        confirmUnusualDates,
      }),
    { wrapper },
  )
}

describe('useInvoiceFinalize', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFinalize(vi.fn())
  })

  it('AUT-3328: confirms the unusual dates the dialog named', async () => {
    const finalizeMutateAsync = vi.fn().mockResolvedValue({ id: 'inv-1', status: 'FINALIZED', invoice_number: 'RE-1' })
    mockFinalize(finalizeMutateAsync)
    const { result } = renderFinalize({ confirmUnusualDates: true })

    act(() => result.current.confirm())

    await waitFor(() =>
      expect(finalizeMutateAsync).toHaveBeenCalledWith({ invoiceId: 'inv-1', confirmUnusualDates: true }),
    )
  })

  it.each([
    ['AT_RECIPIENT_UID_REQUIRED', '/customers/cust-1?returnTo=%2Fsales%2Finvoices%2Finv-1%2Fedit'],
    ['CUSTOMER_IDENTITY_INCOMPLETE', '/customers/cust-1?returnTo=%2Fsales%2Finvoices%2Finv-1%2Fedit'],
    ['SELLER_IDENTITY_INCOMPLETE', undefined],
  ])('AUT-3329: after %s the dialog links the customer: %s', async (code, path) => {
    mockFinalize(vi.fn().mockRejectedValue({ response: { status: 422, data: { statusCode: 422, code, message: 'x' } } }))
    const { result } = renderFinalize({ updateMutateAsync: vi.fn().mockResolvedValue({}) })

    act(() => {
      result.current.confirm()
    })

    await waitFor(() => expect(result.current.errorMessage).not.toBeNull())
    expect(result.current.customerFixPath).toBe(path)
  })

  it('opens the dialog and closes it again when it is dismissed', () => {
    const { result } = renderFinalize()

    act(() => {
      result.current.openDialog()
    })
    expect(result.current.open).toBe(true)

    act(() => {
      result.current.handleOpenChange(false)
    })
    expect(result.current.open).toBe(false)
  })

  it('reports a missing customer and neither saves nor finalizes', () => {
    const updateMutateAsync = vi.fn()
    const finalizeMutateAsync = vi.fn()
    mockFinalize(finalizeMutateAsync)
    const { result } = renderFinalize({ customer: null, updateMutateAsync })

    act(() => {
      result.current.confirm()
    })

    expect(toast.error).toHaveBeenCalledWith(deSales.finalize.missingCustomer)
    expect(updateMutateAsync).not.toHaveBeenCalled()
    expect(finalizeMutateAsync).not.toHaveBeenCalled()
  })

  it('neither saves nor finalizes while a draft save is still running', () => {
    const updateMutateAsync = vi.fn()
    const finalizeMutateAsync = vi.fn()
    mockFinalize(finalizeMutateAsync)
    const { result } = renderFinalize({
      autosave: autosaveWith({ saveStatus: 'saving' }),
      updateMutateAsync,
    })

    act(() => {
      result.current.confirm()
    })

    expect(toast.error).toHaveBeenCalledWith(deSales.finalize.saving)
    expect(updateMutateAsync).not.toHaveBeenCalled()
    expect(finalizeMutateAsync).not.toHaveBeenCalled()
  })

  it('saves the draft, finalizes it and opens the invoice', async () => {
    const autosave = autosaveWith()
    const updateMutateAsync = vi.fn().mockResolvedValue({})
    const finalizeMutateAsync = vi.fn().mockResolvedValue({
      id: 'inv-1',
      status: 'FINALIZED',
      invoice_number: 'RE-2026-0001',
    })
    mockFinalize(finalizeMutateAsync)
    const { result } = renderFinalize({ autosave, updateMutateAsync })

    act(() => {
      result.current.confirm()
    })

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
    })
    expect(autosave.clearPendingSave).toHaveBeenCalled()
    expect(autosave.abortInFlightSave).toHaveBeenCalled()
    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: 'inv-1',
      payload: expect.objectContaining({ customerId: 'cust-1' }),
    })
    expect(finalizeMutateAsync).toHaveBeenCalledWith('inv-1')
  })

  it('reports busy while the finalize request is pending', () => {
    mockFinalize(vi.fn(), true)

    const { result } = renderFinalize()

    expect(result.current.isFinalizeBusy).toBe(true)
    expect(result.current.isFinalizing).toBe(false)
  })

  describe('AUT-4437: less billed than ordered', () => {
    const lines = [{ itemNo: 'BF-100', description: 'Brake pad', ordered: '3', billed: '1', missing: '2' }]
    const unbilled = Object.assign(new Error('unbilled'), {
      status: 409,
      data: { code: 'SALES_ORDER_QUANTITY_UNBILLED', unbilledLines: lines },
    })
    const finalized = { id: 'inv-1', status: 'FINALIZED', invoice_number: 'RE-1' }

    it('lists the lines without an error and sends the confirmation on the next confirm', async () => {
      const mutateAsync = vi.fn().mockRejectedValueOnce(unbilled).mockResolvedValueOnce(finalized)
      mockFinalize(mutateAsync)
      const { result } = renderFinalize()

      act(() => result.current.openDialog())
      act(() => result.current.confirm())
      await waitFor(() => expect(result.current.unbilledLines).toEqual(lines))
      expect(result.current.open).toBe(true)
      expect(result.current.errorMessage).toBeNull()
      expect(toast.error).not.toHaveBeenCalled()
      expect(mutateAsync).toHaveBeenLastCalledWith('inv-1')

      await waitFor(() => expect(result.current.isFinalizing).toBe(false))
      act(() => result.current.confirm())
      await waitFor(() => expect(result.current.open).toBe(false))
      expect(mutateAsync).toHaveBeenLastCalledWith({ invoiceId: 'inv-1', dropUnbilledQuantity: true })
    })

    it('forgets the confirmation when the dialog is closed', async () => {
      mockFinalize(vi.fn().mockRejectedValue(unbilled))
      const { result } = renderFinalize()

      act(() => result.current.openDialog())
      act(() => result.current.confirm())
      await waitFor(() => expect(result.current.unbilledLines).toEqual(lines))
      await waitFor(() => expect(result.current.isFinalizing).toBe(false))
      act(() => result.current.handleOpenChange(false))

      expect(result.current.unbilledLines).toBeNull()
    })
  })
})
