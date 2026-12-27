import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseOrderApi from '@/api/purchase-orders'
import * as download from '@/lib/download'
import type { PurchaseOrder } from '@/api/types'
import { PurchaseOrderSendDialog } from './PurchaseOrderSendDialog'

registerGermanUiForTests()

vi.mock('@/api/purchase-orders')
const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
const orderFiles = vi.hoisted(() => ({ perFile: false }))
vi.mock('@/api/order-files', () => ({ useOrderFiles: () => ({ data: orderFiles }) }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const copy = deFinance.purchaseOrders.detail.send

const po = {
  id: 'po-1',
  order_number: 'PO-2026-0006',
  status: 'DRAFT',
  vendor: { id: 'v1', name: 'Beispiel Teilehandel', email: 'sales@teilehandel.example' },
  items: [{ id: 'i1', unit_cost: '12.50' }],
} as unknown as PurchaseOrder

describe('PurchaseOrderSendDialog (AUT-1568)', () => {
  let sendAsync: ReturnType<typeof vi.fn>
  let onOpenChange: Mock<(open: boolean) => void>
  let onMarkOnly: Mock<() => void>
  let beforeSend: Mock<() => Promise<boolean> | undefined>

  beforeEach(() => {
    vi.clearAllMocks()
    sendAsync = vi.fn().mockResolvedValue({})
    onOpenChange = vi.fn<(open: boolean) => void>()
    onMarkOnly = vi.fn<() => void>()
    beforeSend = vi.fn<() => Promise<boolean> | undefined>().mockResolvedValue(true)
    asMock(purchaseOrderApi.useSendPurchaseOrder).mockReturnValue({ mutateAsync: sendAsync, isPending: false })
    asMock(purchaseOrderApi.useSupplierInformedByPhone).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseOrderApi.fetchPurchaseOrderPdf).mockResolvedValue(new Blob(['%PDF']))
  })
  afterEach(cleanup)

  const renderDialog = () =>
    render(
      <PurchaseOrderSendDialog open onOpenChange={onOpenChange} po={po} beforeSend={beforeSend} onMarkOnly={onMarkOnly} />,
    )

  it('warns about lines without purchase price but still allows sending', async () => {
    const unpriced = { ...po, items: [{ id: 'i1', unit_cost: '12.50' }, { id: 'i2', unit_cost: null }] } as unknown as PurchaseOrder
    render(
      <PurchaseOrderSendDialog open onOpenChange={onOpenChange} po={unpriced} beforeSend={beforeSend} onMarkOnly={onMarkOnly} />,
    )
    expect(screen.getByTestId('po-missing-cost-send')).toHaveTextContent('1 Position ohne EK')
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    await waitFor(() => expect(sendAsync).toHaveBeenCalledTimes(1))
  })

  it('shows no price warning when every line is priced', () => {
    renderDialog()
    expect(screen.queryByTestId('po-missing-cost-send')).not.toBeInTheDocument()
  })

  it('prefills the vendor e-mail and sends to it', async () => {
    renderDialog()
    expect(screen.getByLabelText(copy.recipient)).toHaveValue('sales@teilehandel.example')
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    await waitFor(() =>
      expect(sendAsync).toHaveBeenCalledWith({ id: 'po-1', recipientEmail: 'sales@teilehandel.example', language: 'de' }),
    )
    expect(beforeSend).toHaveBeenCalledTimes(1)
    expect(beforeSend.mock.invocationCallOrder[0]).toBeLessThan(sendAsync.mock.invocationCallOrder[0])
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith(copy.sent.replace('{{email}}', 'sales@teilehandel.example'))
  })

  it('sends to an edited recipient and blocks an empty one', async () => {
    renderDialog()
    const input = screen.getByLabelText(copy.recipient)
    fireEvent.change(input, { target: { value: '' } })
    expect(screen.getByRole('button', { name: copy.submit })).toBeDisabled()
    fireEvent.change(input, { target: { value: 'other@teilehandel.example' } })
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    await waitFor(() =>
      expect(sendAsync).toHaveBeenCalledWith(expect.objectContaining({ recipientEmail: 'other@teilehandel.example' })),
    )
  })

  it('keeps the dialog open and shows the error when sending fails', async () => {
    sendAsync.mockRejectedValue(new Error('boom'))
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(copy.sendFailed)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('WHEN the submit button is clicked twice while the save is running THEN the order is sent once', async () => {
    let finishSave: (saved: boolean) => void = () => {}
    beforeSend.mockReturnValue(new Promise((resolve) => { finishSave = resolve }))
    renderDialog()
    const submit = screen.getByRole('button', { name: copy.submit })
    fireEvent.click(submit)
    expect(submit).toBeDisabled()
    expect(submit).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: copy.markOnly })).toBeDisabled()
    fireEvent.click(submit)
    finishSave(true)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(sendAsync).toHaveBeenCalledTimes(1)
  })

  it('WHEN a double click meets a failure that is already back THEN there is still one request', async () => {
    sendAsync.mockRejectedValue(new Error('boom'))
    renderDialog()
    const submit = screen.getByRole('button', { name: copy.submit })
    fireEvent.click(submit, { detail: 1 })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit, { detail: 2 })
    expect(sendAsync).toHaveBeenCalledTimes(1)
    fireEvent.click(submit, { detail: 1 })
    await waitFor(() => expect(sendAsync).toHaveBeenCalledTimes(2))
  })

  it.each([copy.submit, copy.preview])('WHEN the quantity was not saved THEN "%s" does nothing and the dialog stays', async (name) => {
    beforeSend.mockResolvedValue(false)
    renderDialog()
    const button = screen.getByRole('button', { name })
    fireEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    expect(beforeSend).toHaveBeenCalledTimes(1)
    expect(sendAsync).not.toHaveBeenCalled()
    expect(purchaseOrderApi.fetchPurchaseOrderPdf).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('downloads the PDF preview', async () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: copy.preview }))
    await waitFor(() => expect(download.triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'PO-2026-0006.pdf'))
    expect(purchaseOrderApi.fetchPurchaseOrderPdf).toHaveBeenCalledWith('po-1', 'de')
  })

  it('offers "only mark as sent" without e-mailing', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: copy.markOnly }))
    expect(onMarkOnly).toHaveBeenCalledTimes(1)
    expect(sendAsync).not.toHaveBeenCalled()
  })

  const renderWith = (extra: Partial<PurchaseOrder>) =>
    render(
      <MemoryRouter>
        <PurchaseOrderSendDialog open onOpenChange={onOpenChange} po={{ ...po, ...extra }} beforeSend={beforeSend} onMarkOnly={onMarkOnly} />
      </MemoryRouter>,
    )
  const incomplete = { name: 'Graz', address_street: null, address_zip: null, address_city: null }

  describe('AUT-3299: remark and delivery address', () => {
    let saveNote: ReturnType<typeof vi.fn>
    beforeEach(() => {
      roleMock.role = 'ADMIN'
      saveNote = vi.fn().mockResolvedValue({})
      asMock(purchaseOrderApi.useUpdatePurchaseOrderNote).mockReturnValue({ mutateAsync: saveNote })
    })

    it.each([
      [copy.submit, () => sendAsync],
      [copy.preview, () => asMock(purchaseOrderApi.fetchPurchaseOrderPdf)],
      [copy.markOnly, () => onMarkOnly],
    ])('WHEN a remark is typed and "%s" is clicked THEN it is saved first', async (name, next) => {
      renderDialog()
      fireEvent.change(screen.getByLabelText(copy.note), { target: { value: ' bitte vor 10 Uhr ' } })
      fireEvent.click(screen.getByRole('button', { name }))
      await waitFor(() => expect(next()).toHaveBeenCalledTimes(1))
      expect(saveNote).toHaveBeenCalledWith({ id: 'po-1', supplierNote: 'bitte vor 10 Uhr' })
      expect(saveNote.mock.invocationCallOrder[0]).toBeLessThan(next().mock.invocationCallOrder[0])
    })

    it('shows the stored remark and does not save it again unchanged', async () => {
      renderWith({ supplier_note: 'FIN WVW123' })
      expect(screen.getByLabelText(copy.note)).toHaveValue('FIN WVW123')
      fireEvent.click(screen.getByRole('button', { name: copy.submit }))
      await waitFor(() => expect(sendAsync).toHaveBeenCalledTimes(1))
      expect(saveNote).not.toHaveBeenCalled()
    })

    it.each([copy.submit, copy.markOnly])('WHEN saving the remark fails THEN "%s" goes no further', async (name) => {
      saveNote.mockRejectedValue(new Error('boom'))
      renderDialog()
      fireEvent.change(screen.getByLabelText(copy.note), { target: { value: 'x' } })
      fireEvent.click(screen.getByRole('button', { name }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(sendAsync).not.toHaveBeenCalled()
      expect(onMarkOnly).not.toHaveBeenCalled()
      expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('WHEN the site address is incomplete THEN it warns with a link to the site settings', () => {
      renderWith({ site: incomplete })
      expect(screen.getByTestId('po-missing-address')).toHaveTextContent(copy.missingAddress)
      expect(screen.getByRole('link', { name: copy.addAddress })).toHaveAttribute('href', '/settings/sites')
    })

    it('WHEN the role cannot edit sites THEN the warning names the admin instead of a link', () => {
      roleMock.role = 'SALES'
      renderWith({ site: incomplete })
      expect(screen.getByTestId('po-missing-address')).toHaveTextContent(copy.askAdmin)
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
    })

    it('shows no warning for a complete site address', () => {
      renderWith({ site: { name: 'Graz', address_street: 'Annenstraße 2', address_zip: '8020', address_city: 'Graz' } })
      expect(screen.queryByTestId('po-missing-address')).not.toBeInTheDocument()
    })

    it('WHEN the order was sent already THEN the remark field is gone and the address warning stays', () => {
      renderWith({ status: 'SENT', site: incomplete })
      expect(screen.queryByLabelText(copy.note)).not.toBeInTheDocument()
      expect(screen.getByTestId('po-missing-address')).toBeInTheDocument()
    })

    it('has German and English texts', () => {
      for (const key of ['note', 'missingAddress', 'addAddress', 'askAdmin'] as const) {
        expect(enFinance.purchaseOrders.detail.send[key]).toBeTruthy()
        expect(enFinance.purchaseOrders.detail.send[key]).not.toBe(copy[key])
      }
    })
  })
})

describe('PurchaseOrderSendDialog for a sent order (AUT-3294)', () => {
  const changed = { ...po, status: 'SENT', supplier_change_pending: true } as unknown as PurchaseOrder
  let phoneAsync: ReturnType<typeof vi.fn>
  let sendAsync: ReturnType<typeof vi.fn>
  let onOpenChange: Mock<(open: boolean) => void>

  beforeEach(() => {
    vi.clearAllMocks()
    orderFiles.perFile = false
    sendAsync = vi.fn().mockResolvedValue({})
    phoneAsync = vi.fn().mockResolvedValue({})
    onOpenChange = vi.fn<(open: boolean) => void>()
    asMock(purchaseOrderApi.useSendPurchaseOrder).mockReturnValue({ mutateAsync: sendAsync, isPending: false })
    asMock(purchaseOrderApi.useSupplierInformedByPhone).mockReturnValue({ mutateAsync: phoneAsync, isPending: false })
  })
  afterEach(cleanup)

  const renderDialog = (order: PurchaseOrder) =>
    render(
      <PurchaseOrderSendDialog open onOpenChange={onOpenChange} po={order} beforeSend={() => undefined} onMarkOnly={vi.fn()} />,
    )

  it.each([
    [changed, copy.titleChange],
    [{ ...changed, status: 'CANCELLED' } as PurchaseOrder, copy.titleCancellation],
    [{ ...changed, supplier_change_pending: false } as PurchaseOrder, copy.titleResend],
  ])('names what goes out: %#', (order, title) => {
    renderDialog(order)
    expect(screen.getByRole('heading', { name: title.replace('{{orderNumber}}', 'PO-2026-0006') })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.markOnly })).not.toBeInTheDocument()
  })

  it('WHEN the change is sent THEN the e-mail goes to the vendor and the dialog closes', async () => {
    renderDialog(changed)
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(sendAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'po-1', resend: true }))
    expect(toast.success).toHaveBeenCalledWith(copy.resent.replace('{{email}}', 'sales@teilehandel.example'))
  })

  it('WHEN the vendor was told by phone THEN it is noted without an e-mail', async () => {
    renderDialog(changed)
    fireEvent.click(screen.getByRole('button', { name: copy.byPhone }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(phoneAsync).toHaveBeenCalledWith('po-1')
    expect(sendAsync).not.toHaveBeenCalled()
  })

  it('WHEN noting the call fails THEN an error shows and the dialog stays', async () => {
    phoneAsync.mockRejectedValue(new Error('boom'))
    renderDialog(changed)
    fireEvent.click(screen.getByRole('button', { name: copy.byPhone }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.sendFailed))
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('WHEN the order is confirmed file by file THEN only the phone note remains', () => {
    orderFiles.perFile = true
    renderDialog(changed)
    expect(screen.queryByLabelText(copy.recipient)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.submit })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.byPhone })).toBeInTheDocument()
  })
})
