import { fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useMySites } from '@/api/sites'
import type { SupplierEInvoiceUploadResult } from '@/api/supplier-e-invoices'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import de from '../../../../../../locales/de/finance.json'
import { receipt } from './receipt.fixture'
import { SupplierEInvoiceUploadDialog } from './SupplierEInvoiceUploadDialog'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: null } }) }))

const texts = de.purchaseBills.eInvoice.upload
const request = vi.mocked(fetchWithAuth)

function openUpload(companies: string[]) {
  const data = companies.map((name, index) => ({
    id: `site-${index}`,
    name,
    legalEntityId: `company-${index}`,
    legalEntityName: name,
  }))
  vi.mocked(useMySites).mockReturnValue({ data, isLoading: false } as never)
  renderWithQueryClient(
    <MemoryRouter>
      <SupplierEInvoiceUploadDialog open onOpenChange={vi.fn()} />
    </MemoryRouter>,
  )
}

function answer(result: Omit<SupplierEInvoiceUploadResult, 'filename'>) {
  request.mockResolvedValueOnce(new Response(JSON.stringify({ results: [{ filename: 'x', ...result }] })))
}

describe('uploading e-invoices (AUT-4302)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    request.mockReset()
  })

  it('WHEN several files are picked THEN each goes alone and gets its own result and link', async () => {
    answer({ outcome: 'RECEIVED', receipt: receipt({ purchaseInvoiceId: 'bill-1' }) })
    answer({ outcome: 'RECEIVED', receipt: receipt({ id: 'receipt-2' }) })
    answer({ outcome: 'DUPLICATE', receipt: receipt({ id: 'receipt-3', purchaseInvoiceId: 'bill-3' }) })
    answer({ outcome: 'RECEIVED', receipt: receipt({ status: 'NO_E_INVOICE' }) })
    request.mockRejectedValueOnce(new Error('offline'))
    openUpload(['Werkstatt GmbH'])

    const files = ['a.xml', 'b.xml', 'c.xml', 'd.pdf', 'e.xml'].map((name) => new File(['x'], name))
    fireEvent.change(screen.getByTestId('e-invoice-upload-input'), { target: { files } })

    await waitFor(() => expect(request).toHaveBeenCalledTimes(5))
    await waitFor(() => expect(screen.queryByText(texts.checking)).not.toBeInTheDocument())
    const rows = screen.getAllByTestId('e-invoice-upload-row')
    expect(rows).toHaveLength(5)
    expect(rows[0]).toHaveTextContent(texts.outcome.draft)
    expect(rows[1]).toHaveTextContent(texts.outcome.review)
    expect(rows[2]).toHaveTextContent(texts.outcome.existing)
    expect(rows[3]).toHaveTextContent(texts.outcome.none)
    expect(rows[4].querySelector('.text-destructive')).not.toBeNull()

    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/purchase-bills/bill-1',
      '/?eInvoice=receipt-2',
      '/purchase-bills/bill-3',
    ])
    const form = request.mock.calls[0][1]?.body as FormData
    expect(form.get('legalEntityId')).toBe('company-0')
    expect(form.getAll('files')).toHaveLength(1)
  })

  it('WHEN there are several companies and none is active THEN the company comes first', () => {
    openUpload(['Werkstatt GmbH', 'Handel GmbH'])

    expect(screen.getByTestId('e-invoice-upload-input')).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.companyFirst)
  })
})
