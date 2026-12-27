import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import type { PurchaseInvoice } from '@/api/types'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../../locales/de/finance.json'
import { PurchaseBillDocumentPanel } from './PurchaseBillDocumentPanel'

registerGermanUiForTests()

let role: FixtureRole = 'ACCOUNTING'
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role) }
})

const DOC = de.purchaseBills.document

function bill(overrides: Partial<PurchaseInvoice> = {}): PurchaseInvoice {
  return { id: 'pb-1', status: 'POSTED', vendor_invoice_number: 'R-1', document: null, ...overrides } as PurchaseInvoice
}

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'purchase_bill', id: 'pb-1' })
  return (
    <ul>
      {actions.map((action) => (
        <li key={action.id}>
          <button type="button" onClick={action.onSelect}>{action.label}</button>
        </li>
      ))}
    </ul>
  )
}

function renderPanel(invoice: PurchaseInvoice) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PurchaseBillDocumentPanel invoice={invoice} />
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('late purchase bill document (AUT-3266)', () => {
  afterEach(() => {
    role = 'ACCOUNTING'
    cleanup()
  })

  it.each(['POSTED', 'PAID'] as const)(
    'WHEN a %s bill has no document THEN it can be added once, from the card and from Cmd+K',
    (status) => {
      renderPanel(bill({ status }))

      expect(screen.getByText(DOC.empty)).toBeInTheDocument()
      expect(screen.getByText(DOC.choose)).toBeInTheDocument()
      expect(screen.getByText(DOC.onceOnly)).toBeInTheDocument()
      const click = vi.spyOn(screen.getByTestId<HTMLInputElement>('purchase-bill-document-input'), 'click')
      fireEvent.click(screen.getByRole('button', { name: DOC.attachLate }))
      expect(click).toHaveBeenCalledTimes(1)
    },
  )

  it('WHEN two files are chosen for a posted bill THEN they wait as pages until uploaded once (AUT-3268)', async () => {
    renderPanel(bill())
    const files = [1, 2].map((page) => new File(['x'], `seite-${page}.jpg`, { type: 'image/jpeg' }))

    fireEvent.change(screen.getByTestId('purchase-bill-document-input'), { target: { files } })

    expect(await screen.findByRole('list', { name: DOC.pages.list })).toHaveTextContent(/seite-1\.jpg.*seite-2\.jpg/)
    // The card button and its Cmd+K entry.
    const uploads = screen.getAllByRole('button', { name: DOC.upload })
    expect(uploads).toHaveLength(2)
    for (const upload of uploads) expect(upload).toBeEnabled()
    expect(screen.getByText(DOC.onceOnly)).toBeInTheDocument()
    // The waiting pages are not lost by leaving without a question.
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it.each([
    ['the bill is cancelled', bill({ status: 'CANCELLED' }), 'ACCOUNTING'],
    ['the role may only read', bill(), 'DEMO'],
    [
      'a document exists',
      bill({ document: { filename: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, uploadedAt: '2026-12-09T10:00:00.000Z' } }),
      'ACCOUNTING',
    ],
  ] as const)('WHEN %s THEN there is no upload', (_name, invoice, asRole) => {
    role = asRole
    renderPanel(invoice)

    expect(screen.queryByTestId('purchase-bill-document-input')).not.toBeInTheDocument()
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
  })

  it('WHEN the document was handed in after posting THEN person and time are shown', () => {
    renderPanel(
      bill({
        document: {
          filename: 'a.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
          uploadedAt: '2026-12-09T10:00:00.000Z',
          addedAfterPosting: true,
          addedBy: 'Erika Muster',
        },
      }),
    )

    expect(screen.getByTestId('purchase-bill-document-late')).toHaveTextContent(/Nachgereicht am 09\.12\.2026.*Erika Muster/)
  })
})
