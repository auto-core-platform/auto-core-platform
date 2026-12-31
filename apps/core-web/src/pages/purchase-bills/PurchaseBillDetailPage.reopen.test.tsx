import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import PurchaseBillDetailPage from './PurchaseBillDetailPage'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/features/purchase-bills/components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))

vi.mock('@/features/purchase-bills/hooks/usePurchaseTaxPolicy', async () => {
  const { AT_TAX_POLICY } = await import('@/features/purchase-bills/bill-utils')
  return { usePurchaseTaxPolicy: () => AT_TAX_POLICY }
})

const bill = {
  id: 'bill-1',
  vendor_id: 'vendor-1',
  vendor_invoice_number: 'ER-ALT',
  invoice_date: '2026-03-29',
  due_date: '2026-04-28',
  status: 'DRAFT',
  total_amount: '12.00',
  lines: [{ id: 'line-1', description: 'Fracht', quantity: '1', unit_price: '10', tax_rate: 20 }],
}

/** A server that keeps what was saved. */
function fakeServer() {
  let stored = bill
  const respond = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as Response)
  vi.mocked(fetchWithAuth).mockImplementation((url, init) => {
    if (/unbilled-receipts|vehicle-purchases/.test(String(url))) return respond([])
    if (url !== '/api/purchase-invoices/bill-1') return respond({ data: [], meta: {} })
    if (init?.method === 'PATCH') {
      stored = { ...stored, vendor_invoice_number: JSON.parse(String(init.body)).vendorInvoiceNumber }
    }
    return respond(stored)
  })
}

const patches = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'PATCH')

const open = (client: QueryClient) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/purchase-bills/bill-1']}>
        <Routes>
          <Route path="/purchase-bills/:id" element={<PurchaseBillDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

const numberField = () => screen.findByLabelText(deFinance.purchaseBills.form.vendorBillNumber)

afterEach(cleanup)

describe('PurchaseBillDetailPage reopened after a save on leave (AUT-3322)', () => {
  it('shows the saved value, not the bill cached before the edit', async () => {
    fakeServer()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const first = open(client)
    fireEvent.change(await numberField(), { target: { value: 'ER-NEU' } })

    first.unmount()
    await waitFor(() => expect(patches()).toHaveLength(1))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    open(client)

    expect(await numberField()).toHaveValue('ER-NEU')
  })
})
