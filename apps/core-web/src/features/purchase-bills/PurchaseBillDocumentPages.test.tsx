import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { PurchaseBillDocumentPanel } from './components/PurchaseBillDocumentPanel'
import { PurchaseBillStagedDocument } from './components/PurchaseBillStagedDocument'

const mutate = vi.fn()
const role = vi.hoisted(() => ({ current: 'ADMIN' }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role.current as 'ADMIN') }
})
vi.mock('@/api/purchase-invoice-document', () => ({
  useUploadPurchaseInvoiceDocument: () => ({ mutate, isPending: false }),
  usePurchaseInvoiceDocumentBlob: () => ({ data: undefined, isError: false, isLoading: false }),
}))

const DOC = deFinance.purchaseBills.document
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const choose = (files: File[], testId = 'purchase-bill-document-input') =>
  fireEvent.change(screen.getByTestId(testId), { target: { files } })
const pageNames = () =>
  within(screen.getByRole('list', { name: DOC.pages.list }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

function Draft() {
  const [pages, setPages] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  return (
    <PurchaseBillDocumentPanel
      invoice={{ id: 'b1', document: null, status: 'DRAFT', vendor_invoice_number: 'R-1' }}
      draft={{ pages, onPagesChange: setPages, busy, onBusyChange: setBusy }}
    />
  )
}

function Staged({ onPages }: { onPages: (names: string[]) => void }) {
  const [pages, setPages] = useState<File[]>([])
  return (
    <PurchaseBillStagedDocument
      pages={pages}
      onChange={(next) => {
        setPages(next)
        onPages(next.map((file) => file.name))
      }}
    />
  )
}

describe('bill document pages (AUT-3268)', () => {
  beforeEach(() => {
    mutate.mockReset()
    role.current = 'ADMIN'
  })

  it('offers a camera input that opens the rear camera, shown on touch devices only', () => {
    render(<Staged onPages={vi.fn()} />)
    const camera = screen.getByTestId('purchase-bill-document-camera')
    expect(camera).toHaveAttribute('capture', 'environment')
    expect(camera).toHaveAttribute('accept', 'image/*')
    expect(camera.closest('label')).toHaveClass('hidden', 'pointer-coarse:inline-flex', 'min-h-11')
  })

  it('accepts HEIC in the file dialog, several files at once', () => {
    render(<Staged onPages={vi.fn()} />)
    const input = screen.getByTestId('purchase-bill-document-input')
    expect(input.getAttribute('accept')).toContain('image/heic')
    expect(input).toHaveAttribute('multiple')
  })

  it('collects camera photos and files as pages of the new bill and reorders them', async () => {
    const onPages = vi.fn()
    render(<Staged onPages={onPages} />)

    choose([photo('eins.jpg')], 'purchase-bill-document-camera')
    await waitFor(() => expect(onPages).toHaveBeenLastCalledWith(['eins.jpg']))
    choose([photo('zwei.jpg'), new File(['x'], 'drei.heic', { type: 'image/heic' })])
    await waitFor(() => expect(onPages).toHaveBeenLastCalledWith(['eins.jpg', 'zwei.jpg', 'drei.heic']))

    fireEvent.click(screen.getByRole('button', { name: DOC.pages.up.replace('{{number}}', '3') }))
    expect(pageNames()).toEqual(['Seite 1 · eins.jpg', 'Seite 2 · drei.heic', 'Seite 3 · zwei.jpg'])
    fireEvent.click(screen.getByRole('button', { name: DOC.pages.remove.replace('{{number}}', '1') }))
    expect(onPages).toHaveBeenLastCalledWith(['drei.heic', 'zwei.jpg'])
  })

  it('shows why a PDF next to a photo is refused', async () => {
    const onPages = vi.fn()
    render(<Staged onPages={onPages} />)
    choose([photo('a.jpg'), new File(['x'], 'b.pdf', { type: 'application/pdf' })])
    expect(await screen.findByRole('alert')).toHaveTextContent(DOC.toast.pdfAlone)
    expect(onPages).not.toHaveBeenCalled()
  })

  it('uploads a single chosen file of a draft right away', async () => {
    render(<Draft />)
    const file = photo('a.jpg')
    choose([file])
    await waitFor(() => expect(mutate).toHaveBeenCalledWith([file], expect.anything()))
    expect(screen.queryByRole('button', { name: DOC.upload })).not.toBeInTheDocument()
  })

  it('uploads the pages of a draft in the chosen order after the upload button', async () => {
    render(<Draft />)
    const [first, second] = [photo('a.jpg'), photo('b.jpg')]
    choose([first, second])
    fireEvent.click(await screen.findByRole('button', { name: DOC.pages.down.replace('{{number}}', '1') }))
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: DOC.upload }))
    expect(mutate).toHaveBeenCalledWith([second, first], expect.anything())
  })

  it('hides the upload button from a role that may not change bills', async () => {
    role.current = 'TECH'
    render(<Draft />)
    choose([photo('a.jpg'), photo('b.jpg')])
    await screen.findByRole('list', { name: DOC.pages.list })
    expect(screen.queryByRole('button', { name: DOC.upload })).not.toBeInTheDocument()
  })

  it('has the new texts in English too', () => {
    expect(enFinance.purchaseBills.document.takePhoto).toBe('Take photo')
    expect(Object.keys(enFinance.purchaseBills.document.pages)).toEqual(Object.keys(DOC.pages))
  })
})
