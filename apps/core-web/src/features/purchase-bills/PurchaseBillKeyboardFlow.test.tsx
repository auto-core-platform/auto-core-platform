import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import * as postingLockApi from '@/api/usePostingLock'
import type { PurchaseInvoice } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { KeyboardShortcutsOverlay } from '@/features/shortcuts/KeyboardShortcutsOverlay'
import { setSingleKeyShortcutsEnabled } from '@/features/shortcuts/single-key-shortcuts-setting'
import PurchaseBillCreatePage from '@/pages/purchase-bills/PurchaseBillCreatePage'
import PurchaseBillDetailPage from '@/pages/purchase-bills/PurchaseBillDetailPage'
import { PurchaseBillForm } from './PurchaseBillForm'

registerGermanUiForTests()

vi.mock('./components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  const access = accessForRole('ACCOUNTING')
  return { useAccess: () => access }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/usePostingLock')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const vendor = { id: 'vendor-1', name: 'Vendor One' }
const draft = {
  id: 'bill-1',
  vendor_id: 'vendor-1',
  vendor,
  vendor_invoice_number: 'RE-1',
  invoice_date: '2026-03-10',
  due_date: '2026-04-28',
  status: 'DRAFT',
  total_amount: '120.00',
  lines: [{ id: 'line-1', description: 'Fracht', quantity: '1', unit_price: '100', tax_rate: '20' }],
} as unknown as PurchaseInvoice

const create = vi.fn()
const post = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  create.mockResolvedValue(draft)
  post.mockResolvedValue({ ...draft, status: 'POSTED' })
  asMock(postingLockApi.usePostingLock).mockReturnValue({ lockDay: null, lockedUntil: null, closingUntil: null })
  asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
  asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [vendor] }, isLoading: false })
  asMock(vendorApi.useVendor).mockImplementation((id: string) => ({ data: id ? vendor : undefined, isLoading: false }))
  asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
  asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: create, isPending: false })
  asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(draft), isPending: false })
  asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: post, isPending: false })
  asMock(purchaseApi.useReturnPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
  asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(purchaseApi.usePurchaseInvoice).mockReturnValue({ data: draft, isLoading: false, error: null })
  asMock(purchaseApi.purchaseInvoiceDetailQueryOptions).mockReturnValue({ queryFn: async () => draft })
})

function Where() {
  const location = useLocation()
  return <p data-testid="where">{`${location.pathname} ${JSON.stringify(location.state)}`}</p>
}

function mount(ui: React.ReactNode, entry: string | { pathname: string; state: unknown } = '/purchase-bills/new') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Routes>
          <Route path="*" element={<>{ui}<Where /></>} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const newForm = (onSuccess = vi.fn(), initialVendorId = 'vendor-1') => (
  <PurchaseBillForm initialVendorId={initialVendorId} onSuccess={onSuccess} onCancel={vi.fn()} />
)

const search = () => document.getElementById('bill-item-search') as HTMLInputElement
const number = () => document.getElementById('vendorInvoiceNumber') as HTMLInputElement
const ctrlEnter = (target: Element = document.body) => fireEvent.keyDown(target, { key: 'Enter', ctrlKey: true })

async function addFreeLine(text: string) {
  search().focus()
  fireEvent.change(search(), { target: { value: text } })
  await waitFor(() => expect(screen.getByRole('option')).toBeInTheDocument())
  fireEvent.keyDown(search(), { key: 'Enter' })
  return waitFor(() => expect(screen.getByRole('textbox', { name: 'Stückkosten' })).toHaveFocus())
}

describe('Purchase bill keyboard flow (AUT-3261)', () => {
  it('starts in the supplier of a new bill', async () => {
    mount(newForm(vi.fn(), ''))
    await waitFor(() => expect(document.getElementById('vendor-combobox')).toHaveFocus())
  })

  it('starts in the bill number when the supplier is preset', async () => {
    mount(newForm())
    await waitFor(() => expect(number()).toHaveFocus())
  })

  it('moves to the unit cost after a free line and back to the search with Enter', async () => {
    mount(newForm())
    await addFreeLine('Fracht')
    const cost = screen.getByRole('textbox', { name: 'Stückkosten' })
    fireEvent.change(cost, { target: { value: '100' } })
    fireEvent.keyDown(cost, { key: 'Enter' })
    expect(search()).toHaveFocus()
  })

  it('creates the draft with Ctrl+Enter and asks for the post dialog', async () => {
    const onSuccess = vi.fn()
    mount(newForm(onSuccess))
    fireEvent.change(number(), { target: { value: 'RE-1' } })
    await addFreeLine('Fracht')
    fireEvent.change(screen.getByRole('textbox', { name: 'Stückkosten' }), { target: { value: '100' } })
    ctrlEnter(screen.getByRole('textbox', { name: 'Stückkosten' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(draft, 'post'))
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('marks the missing fields and creates nothing on an empty form', async () => {
    mount(newForm())
    ctrlEnter()
    await waitFor(() => expect(number()).toHaveAttribute('aria-invalid', 'true'))
    expect(create).not.toHaveBeenCalled()
  })

  it('offers "Anlegen und buchen" in Cmd+K', async () => {
    const palette = renderHook(() => useMountedPageActions())
    mount(newForm())
    await waitFor(() =>
      expect(palette.result.current.map((item) => item.id)).toContain(ENTITY_ACTION_IDS.purchaseBillCreateAndPost),
    )
  })

  it.each([true, false])('lists Ctrl+Enter in the key help (single keys on: %s)', async (singleKeys) => {
    setSingleKeyShortcutsEnabled(singleKeys)
    mount(<>{newForm()}<KeyboardShortcutsOverlay open onOpenChange={vi.fn()} /></>)
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(dialog).toHaveTextContent(/Anlegen und buchen.*Ctrl.*Enter/))
    setSingleKeyShortcutsEnabled(true)
  })

  it('opens the post dialog of a draft with Ctrl+Enter', async () => {
    mount(<PurchaseBillForm initialData={draft} onSuccess={vi.fn()} onCancel={vi.fn()} />)
    ctrlEnter()
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('opens the post dialog once for a draft reached with Ctrl+Enter', async () => {
    mount(<PurchaseBillForm initialData={draft} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      pathname: '/purchase-bills/bill-1',
      state: { openPostDialog: true },
    })
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByTestId('where', { exact: false })).toHaveTextContent('/purchase-bills/bill-1 null')
  })

  it('posts and opens the next bill with the same invoice date', async () => {
    mount(<PurchaseBillDetailPage />, '/purchase-bills/bill-1')
    ctrlEnter()
    const next = await screen.findByRole('button', { name: 'Buchen und nächste' })
    await waitFor(() => expect(next).toBeEnabled())
    await act(async () => fireEvent.click(next))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/purchase-bills/new {"invoiceDate":"2026-03-10"}'),
    )
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('stays on the bill when posting with "next" fails', async () => {
    post.mockRejectedValue(new Error('nope'))
    mount(<PurchaseBillDetailPage />, '/purchase-bills/bill-1')
    ctrlEnter()
    const next = await screen.findByRole('button', { name: 'Buchen und nächste' })
    await waitFor(() => expect(next).toBeEnabled())
    await act(async () => fireEvent.click(next))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(post).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('where')).toHaveTextContent('/purchase-bills/bill-1')
  })

  it('takes the carried invoice date into the empty form', async () => {
    mount(<PurchaseBillCreatePage />, { pathname: '/purchase-bills/new', state: { invoiceDate: '2026-03-10' } })
    expect(document.getElementById('invoiceDate')).toHaveValue('10.03.2026')
    expect(number()).toHaveValue('')
    await waitFor(() => expect(document.getElementById('vendor-combobox')).toHaveFocus())
  })
})
