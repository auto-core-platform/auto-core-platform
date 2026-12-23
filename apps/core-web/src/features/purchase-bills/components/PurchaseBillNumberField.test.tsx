import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { fetchWithAuth } from '@/api/client'
import type { PurchaseBillFormModel } from '../form-model'
import { PurchaseBillNumberField } from './PurchaseBillNumberField'

registerGermanUiForTests()

vi.mock('@/api/client')

const similar = { id: 'bill-8', vendorInvoiceNumber: 'RE-2026/001', invoiceDate: '2026-03-02', totalAmount: 120 }

function Harness() {
  const [vendorId, setVendorId] = useState('vendor-1')
  const [documentTotal, setDocumentTotal] = useState('')
  const form = {
    vendorId,
    vendorInvoiceNumber: 'RE 2026 001',
    setVendorInvoiceNumber: vi.fn(),
    queueSave: vi.fn(),
    requiredErrors: {},
    invoiceDate: '2026-03-02',
    documentTotal,
    lines: [],
  } as unknown as PurchaseBillFormModel
  return (
    <>
      <PurchaseBillNumberField form={form} />
      <input aria-label="amount" value={documentTotal} onChange={(event) => setDocumentTotal(event.target.value)} />
      <button type="button" onClick={() => setVendorId('vendor-2')}>
        other vendor
      </button>
    </>
  )
}

function renderChecked() {
  vi.mocked(fetchWithAuth).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ duplicate: null, similar }),
  } as Response)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.blur(screen.getByLabelText(/Lieferanten-Rechnungsnr/))
}

const type = (value: string) => fireEvent.change(screen.getByLabelText('amount'), { target: { value } })
const requests = () => vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))

describe('PurchaseBillNumberField while the amount is typed (AUT-3253)', () => {
  afterEach(() => vi.resetAllMocks())

  it('keeps the hint mounted and sends one request after the typing pause', async () => {
    renderChecked()
    const hint = await screen.findByTestId('vendor-bill-similar-hint')

    for (const value of ['1', '12', '120']) {
      type(value)
      expect(screen.getByTestId('vendor-bill-similar-hint')).toBe(hint)
    }
    expect(requests()).toHaveLength(1)

    await vi.waitFor(() => expect(requests()).toHaveLength(2), { timeout: 2000 })
    expect(requests()[1]).toContain('invoiceDate=2026-03-02&amount=120')
    expect(screen.getByTestId('vendor-bill-similar-hint')).toBe(hint)
  })

  it('drops the hint at once for another vendor', async () => {
    renderChecked()
    await screen.findByTestId('vendor-bill-similar-hint')

    fireEvent.click(screen.getByRole('button', { name: 'other vendor' }))

    expect(screen.queryByTestId('vendor-bill-similar-hint')).toBeNull()
  })
})
