import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as documentApi from '@/api/purchase-invoice-document'
import * as duplicateApi from '@/api/usePurchaseBillDuplicate'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import * as siteAdminApi from '@/api/site-admin'
import * as authApi from '@/api/auth-session'
import * as sitesApi from '@/api/sites'
import { getLegalEntityChoice } from '@/features/purchase-bills/legal-entity-choice'
import { AUTO_CREATE_DELAY_MS } from '@/features/purchase-bills/hooks/usePurchaseBillAutoCreate'
import PurchaseBillCreatePage from './PurchaseBillCreatePage'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/usePurchaseBillDuplicate')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('@/api/site-admin')
vi.mock('@/api/auth-session')
vi.mock('@/api/sites')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const text = deFinance.purchaseBills
const draft = { id: 'bill-9', vendor_invoice_number: 'RE-9', status: 'DRAFT', draft_revision: 3, lines: [], total_amount: '12.00' }

let create: ReturnType<typeof vi.fn>
let update: ReturnType<typeof vi.fn>
let check: ReturnType<typeof vi.fn>

function Address() {
  const location = useLocation()
  return <p data-testid="address">{location.pathname + location.search}</p>
}

function renderPage(url = '/purchase-bills/new?vendorId=vendor-1') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Link to="/sales-invoices">Verkauf</Link>
        <Address />
        <Routes>
          <Route path="/purchase-bills/new" element={<PurchaseBillCreatePage />} />
          <Route path="*" element={<p>other page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const address = () => screen.getByTestId('address').textContent
const numberField = () => screen.getByLabelText(text.form.vendorBillNumber)

async function addPricedLine(cost = '10') {
  const search = screen.getByPlaceholderText(text.form.searchPartsPlaceholder)
  // As in the browser: typing the part moves the focus out of the number field, where a new bill starts.
  act(() => search.focus())
  fireEvent.change(search, { target: { value: 'Fracht' } })
  await wait(400)
  fireEvent.keyDown(search, { key: 'Enter' })
  fireEvent.change(screen.getAllByRole('textbox', { name: /Stückkosten/ })[0], { target: { value: cost } })
}

function beforeUnloadBlocked() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.clearAllMocks()
  create = vi.fn().mockResolvedValue(draft)
  update = vi.fn().mockResolvedValue(draft)
  check = vi.fn().mockResolvedValue({ duplicate: null, similar: null })
  asMock(duplicateApi.duplicateBillCheckQuery).mockImplementation(() => ({ queryKey: ['duplicate'], queryFn: check, staleTime: 0 }))
  asMock(duplicateApi.useDuplicateBillNumber).mockReturnValue({ data: undefined })
  // The real legal entity field: it presets the active site's entity on mount, which is not the user's input.
  asMock(siteAdminApi.useLegalEntities).mockReturnValue({
    data: [
      { id: 'le-1', name: 'Autohaus GmbH', is_active: true, country_iso: 'AT' },
      { id: 'le-2', name: 'Service GmbH', is_active: true, country_iso: 'AT' },
    ],
  })
  asMock(authApi.useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } })
  asMock(sitesApi.useMySites).mockReturnValue({ data: [{ id: 'site-1', legalEntityId: 'le-2' }] })
  asMock(purchaseApi.useAssignPurchaseInvoiceLegalEntity).mockReturnValue({ mutate: vi.fn(), isPending: false })
  asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
  asMock(purchaseApi.usePurchaseInvoice).mockReturnValue({ data: undefined })
  asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: create })
  asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: update, isPending: false })
  asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
  asMock(purchaseApi.useReturnPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
  asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
  asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
  asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
  asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
})

afterEach(() => vi.useRealTimers())

describe('new purchase bill: leaving (AUT-3262)', () => {
  it('WHEN the form is empty THEN a link leaves and a reload is not held', () => {
    renderPage()
    expect(getLegalEntityChoice()).toBe('le-2')
    expect(beforeUnloadBlocked()).toBe(false)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(address()).toBe('/sales-invoices')
  })

  async function pickEntity(name: string) {
    fireEvent.keyDown(screen.getByRole('combobox', { name: text.form.legalEntity }), { key: 'ArrowDown' })
    await wait(0)
    fireEvent.click(screen.getByRole('option', { name }))
    await wait(0)
  }

  it('WHEN the user picks another legal entity THEN leaving asks', async () => {
    renderPage()
    await pickEntity('Autohaus GmbH')
    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it("WHEN the user goes back to the site's legal entity THEN the form counts as empty", async () => {
    renderPage()
    await pickEntity('Autohaus GmbH')
    await pickEntity('Service GmbH')
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('WHEN a number is typed THEN a link and a reload ask, and "stay" keeps the input', () => {
    renderPage()
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(text.leave.message)
    fireEvent.click(within(dialog).getByRole('button', { name: text.leave.stay }))
    expect(numberField()).toHaveValue('RE-9')
    expect(address()).toContain('/purchase-bills/new')
  })

  it('WHEN "discard" is chosen THEN the link target opens and nothing is created', async () => {
    renderPage()
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    fireEvent.click(screen.getByRole('button', { name: text.leave.discard }))
    await wait(AUTO_CREATE_DELAY_MS * 2)
    expect(address()).toBe('/sales-invoices')
    expect(create).not.toHaveBeenCalled()
  })
})

describe('new purchase bill: automatic draft (AUT-3262)', () => {
  async function fillBill() {
    renderPage()
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    await addPricedLine()
  }

  it('WHEN supplier, number and a priced position are there THEN exactly one draft is created, also on a double click', async () => {
    let finish: (value: unknown) => void = () => {}
    create.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    const button = screen.getByRole('button', { name: /Entwurf anlegen/ })
    fireEvent.click(button)
    fireEvent.click(button)
    await act(async () => finish(draft))
    await wait(AUTO_CREATE_DELAY_MS * 2)

    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).toMatchObject({ vendorInvoiceNumber: 'RE-9', vendorId: 'vendor-1' })
    expect(address()).toBe('/purchase-bills/new?draft=bill-9')
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('WHEN the button is double-clicked before the pause ends THEN one bill is created', async () => {
    create.mockImplementation(() => new Promise(() => {}))
    await fillBill()
    const button = screen.getByRole('button', { name: /Entwurf anlegen/ })
    fireEvent.click(button)
    fireEvent.click(button)
    await wait(AUTO_CREATE_DELAY_MS * 2)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('WHEN the number changes while the draft is created THEN the change is saved to the draft', async () => {
    let finish: (value: unknown) => void = () => {}
    create.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    fireEvent.change(numberField(), { target: { value: 'RE-9a' } })
    await act(async () => finish(draft))
    await wait(2000)

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'bill-9', payload: expect.objectContaining({ vendorInvoiceNumber: 'RE-9a' }) }),
    )
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('WHEN the automatic draft is posted with "post and next" THEN an empty form opens', async () => {
    const posted = { ...draft, status: 'POSTED', invoice_date: '2026-03-02T00:00:00.000Z' }
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(posted) })
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.postBill }))
    await wait(100)
    fireEvent.click(screen.getByRole('button', { name: text.form.postAndNext }))
    await wait(100)

    expect(address()).toBe('/purchase-bills/new')
    expect(numberField()).toHaveValue('')
  })

  it('WHEN someone else saved the new draft first THEN the conflict shows and "reload" opens the bill', async () => {
    let finish: (value: unknown) => void = () => {}
    create.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    update.mockRejectedValue({ status: 409, data: { code: 'PURCHASE_INVOICE_STALE' } })
    asMock(purchaseApi.usePurchaseInvoice).mockReturnValue({ data: undefined, refetch: vi.fn().mockResolvedValue({}) })
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    fireEvent.change(numberField(), { target: { value: 'RE-9a' } })
    await act(async () => finish(draft))
    await wait(2000)

    expect(update.mock.calls[0][0].payload).toMatchObject({ expectedRevision: 3 })
    fireEvent.click(screen.getByRole('button', { name: text.conflict.reload }))
    await wait(100)
    expect(address()).toBe('/purchase-bills/bill-9')
  })

  it('WHEN the page is left while the draft is created THEN the late answer does not pull the user back', async () => {
    let finish: (value: unknown) => void = () => {}
    create.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    fireEvent.click(screen.getByRole('button', { name: text.leave.discard }))
    await act(async () => finish(draft))
    await wait(1000)
    expect(address()).toBe('/sales-invoices')
  })

  it.each([
    ['a PDF', 'beleg.pdf', 'application/pdf', 1],
    ['a camera photo, which may get more pages', 'seite-1.jpg', 'image/jpeg', 0],
  ])('WHEN %s is chosen THEN the automatic draft uploads %d file(s) and keeps the rest waiting (AUT-3268)', async (_label, name, type, uploads) => {
    const upload = vi.spyOn(documentApi, 'uploadNewPurchaseInvoiceDocument').mockResolvedValue(undefined as never)
    renderPage()
    fireEvent.change(screen.getByTestId('purchase-bill-document-input'), {
      target: { files: [new File(['x'], name, { type })] },
    })
    await wait(100)
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    await addPricedLine()
    await wait(AUTO_CREATE_DELAY_MS + 100)

    expect(create).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledTimes(uploads)
    const waiting = screen.queryByRole('list', { name: text.document.pages.list })
    expect(Boolean(waiting)).toBe(uploads === 0)
    upload.mockRestore()
  })

  it('WHEN a photo still waits on the automatic draft THEN leaving asks, until it is uploaded (AUT-3268)', async () => {
    const mutate = vi.fn((_files: File[], options: { onSuccess: () => void }) => options.onSuccess())
    const upload = vi
      .spyOn(documentApi, 'useUploadPurchaseInvoiceDocument')
      .mockReturnValue({ mutate, isPending: false } as never)
    renderPage()
    fireEvent.change(screen.getByTestId('purchase-bill-document-input'), {
      target: { files: [new File(['x'], 'seite-1.jpg', { type: 'image/jpeg' })] },
    })
    await wait(100)
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    await addPricedLine()
    await wait(AUTO_CREATE_DELAY_MS + 100)
    expect(address()).toBe('/purchase-bills/new?draft=bill-9')

    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(text.leave.documentMessage)
    fireEvent.click(within(dialog).getByRole('button', { name: text.leave.stay }))

    fireEvent.click(screen.getByRole('button', { name: text.document.upload }))
    await wait(100)
    expect(beforeUnloadBlocked()).toBe(false)
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    expect(address()).toBe('/sales-invoices')
    upload.mockRestore()
  })

  it('WHEN a position has no price THEN no draft is created', async () => {
    renderPage()
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    await addPricedLine('')
    await wait(AUTO_CREATE_DELAY_MS * 2)
    expect(create).not.toHaveBeenCalled()
  })

  it('WHEN the number field still has focus THEN creating waits until it is left', async () => {
    renderPage()
    await addPricedLine()
    numberField().focus()
    fireEvent.change(numberField(), { target: { value: 'RE-9' } })
    await wait(AUTO_CREATE_DELAY_MS * 2)
    expect(create).not.toHaveBeenCalled()
    act(() => numberField().blur())
    await wait(AUTO_CREATE_DELAY_MS + 100)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a similar bill exists', () => check.mockResolvedValue({ duplicate: null, similar: { id: 'x' } })],
    ['the number is taken', () => check.mockResolvedValue({ duplicate: { id: 'x' }, similar: null })],
    ['the check fails', () => check.mockRejectedValue(new Error('offline'))],
  ])('WHEN %s THEN no draft is created by itself and leaving still asks', async (_label, arrange) => {
    arrange()
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS * 3)
    expect(create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Verkauf' }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('WHEN creating fails THEN it is not retried by itself', async () => {
    create.mockRejectedValue(new Error('boom'))
    await fillBill()
    await wait(AUTO_CREATE_DELAY_MS * 4)
    expect(create).toHaveBeenCalledTimes(1)
    expect(address()).toContain('vendorId=vendor-1')
  })

  it('WHEN the page is reloaded with the draft in the address THEN that bill opens', () => {
    renderPage('/purchase-bills/new?draft=bill-9')
    expect(address()).toBe('/purchase-bills/bill-9')
  })
})
