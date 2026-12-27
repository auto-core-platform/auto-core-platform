import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PurchaseInvoice } from '@/api/types'
import { toLocalDateIsoString } from '../bill-utils'
import { usePurchaseBillForm } from './usePurchaseBillForm'

const updateMock = vi.hoisted(() => vi.fn())

vi.mock('@/api/vendors', async () => {
  const { useQuery } = await import('@tanstack/react-query')
  const vendors: Record<string, unknown> = {
    a: { id: 'a', payment_term_days: 14, skonto_days: 7, skonto_percent: '2.00' },
    b: { id: 'b', payment_term_days: 10 },
  }
  const vendorDetailQuery = (id: string) => ({
    queryKey: ['vendor', id],
    queryFn: () => Promise.resolve(vendors[id] ?? null),
  })
  return { vendorDetailQuery, useVendor: (id: string) => useQuery({ ...vendorDetailQuery(id), enabled: !!id }) }
})
vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: { data: [] }, isFetching: false }) }))
vi.mock('./usePurchaseTaxPolicy', () => ({ usePurchaseTaxPolicy: () => undefined }))
vi.mock('@/api/usePurchaseInvoices', () => ({
  useUnbilledReceipts: () => ({ data: [], isLoading: false }),
  useCreatePurchaseInvoice: () => ({ mutateAsync: vi.fn() }),
  useUpdatePurchaseInvoice: () => ({ mutateAsync: updateMock }),
  usePostPurchaseInvoice: () => ({ mutateAsync: vi.fn() }),
  useDeletePurchaseInvoiceLine: () => ({ mutateAsync: vi.fn() }),
  useReturnPurchaseInvoice: () => ({ mutateAsync: vi.fn() }),
}))

/** A saved draft of supplier a (14 days net) dated 20.12., due as given. */
async function renderDraft(dueDate: string) {
  const draft = {
    id: 'bill-1',
    vendor_id: 'a',
    vendor_invoice_number: 'ER-1',
    invoice_date: '2026-12-20',
    due_date: dueDate,
    status: 'DRAFT',
    total_amount: '1200.00',
    skonto_percent: '2.00',
    skonto_deadline: '2026-12-27',
    lines: [],
  } as unknown as PurchaseInvoice
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = renderHook((initialData: PurchaseInvoice) => usePurchaseBillForm({ initialData, onSuccess: vi.fn(), onCancel: vi.fn() }), {
    initialProps: draft,
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  await waitFor(() => expect(client.getQueryData(['vendor', 'a'])).toBeDefined())
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  /** The detail query refetches after a save and hands the form the stored values. */
  const refetch = (payload: { vendorId: string; invoiceDate: string; dueDate: string }) =>
    view.rerender({ ...draft, vendor_id: payload.vendorId, invoice_date: payload.invoiceDate, due_date: payload.dueDate })
  return {
    get current() {
      return view.result.current
    },
    refetch,
  }
}

type Form = Awaited<ReturnType<typeof renderDraft>>

function changeInvoiceDate(form: Form, invoiceDate: string) {
  act(() => {
    form.current.setInvoiceDate(invoiceDate)
    form.current.queueSave({ invoiceDate }, true)
  })
}

async function savedPayload() {
  await waitFor(() => expect(updateMock).toHaveBeenCalled())
  return updateMock.mock.calls.at(-1)![0].payload
}

describe('due date of a saved purchase bill draft (AUT-3260)', () => {
  beforeEach(() => {
    updateMock.mockReset().mockResolvedValue(undefined)
  })

  it('moves a due date from the terms and the Skonto deadline with the invoice date', async () => {
    const form = await renderDraft('2027-01-03')
    expect(form.current.dueSuggestion).toBeNull()

    changeInvoiceDate(form, '2026-11-01')

    expect(form.current.dueDate).toBe('2026-11-15')
    expect(form.current.skonto?.deadline).toBe('2026-11-08')
    expect(await savedPayload()).toMatchObject({
      dueDate: toLocalDateIsoString('2026-11-15'),
      skontoDeadline: '2026-11-08',
    })
  })

  it.each([
    ['an invoice date change', (form: Form) => changeInvoiceDate(form, '2026-11-01'), '2026-11-24', '2027-01-03'],
    ['a supplier change', (form: Form) => act(() => form.current.applyVendorChange('b')), '2026-11-20', '2026-12-30'],
  ])('keeps following after %s was saved and refetched', async (_case, firstChange, next, back) => {
    const form = await renderDraft('2027-01-03')
    firstChange(form)
    form.refetch(await savedPayload())

    updateMock.mockClear()
    changeInvoiceDate(form, '2026-11-10')
    expect(form.current.dueDate).toBe(next)
    expect(form.current.dueSuggestion).toBeNull()
    expect(await savedPayload()).toMatchObject({ dueDate: toLocalDateIsoString(next) })

    updateMock.mockClear()
    changeInvoiceDate(form, '2026-12-20')
    expect(form.current.dueDate).toBe(back)
    expect(await savedPayload()).toMatchObject({ dueDate: toLocalDateIsoString(back) })
  })

  it('keeps a due date typed by hand and takes over the suggested one', async () => {
    const form = await renderDraft('2027-01-31')

    changeInvoiceDate(form, '2026-11-01')

    expect(form.current.dueDate).toBe('2027-01-31')
    expect(form.current.dueSuggestion).toBe('2026-11-15')
    expect(await savedPayload()).toMatchObject({ dueDate: toLocalDateIsoString('2027-01-31') })

    updateMock.mockClear()
    act(() => {
      form.current.setDueDate(null)
      form.current.queueSave({ dueDate: '2026-11-15' }, true)
    })
    expect(await savedPayload()).toMatchObject({ dueDate: toLocalDateIsoString('2026-11-15') })
    expect(form.current.dueSuggestion).toBeNull()
    // taken over means it follows again
    changeInvoiceDate(form, '2026-11-02')
    expect(form.current.dueDate).toBe('2026-11-16')
  })

  it('saves the terms of the new supplier after a supplier change', async () => {
    const form = await renderDraft('2027-01-03')

    act(() => form.current.applyVendorChange('b'))

    expect(await savedPayload()).toMatchObject({ vendorId: 'b', dueDate: toLocalDateIsoString('2026-12-30') })
  })
})
