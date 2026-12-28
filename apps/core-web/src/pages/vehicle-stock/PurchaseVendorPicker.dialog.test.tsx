import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { PurchaseVendorPicker } from './PurchaseVendorPicker'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('PurchaseVendorPicker create dialog (AUT-3710)', () => {
  it('WHEN the create is refused THEN the dialog opens again with the entries and the error at the field', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
      if (init?.method === 'POST') return json(400, { statusCode: 400, code: 'VENDOR_VAT_ID_INVALID' })
      if (String(input).includes('/duplicates')) return json(200, [])
      return json(200, { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } })
    })
    const onChange = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PurchaseVendorPicker value="" onChange={onChange} />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: /neu|new/i }))
    fill(deFinance.columns.name, 'Bosch')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.dialog.moreDetails }))
    fill(deFinance.vendors.detail.address.street, 'Ring 1')
    fill(deFinance.vendors.detail.address.vatId, 'DE1')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.dialog.saveVendor }))

    const vatId = await screen.findByLabelText(deFinance.vendors.detail.address.vatId)
    await waitFor(() => expect(vatId).toHaveAccessibleDescription(deErrors.codes.VENDOR_VAT_ID_INVALID))
    expect(screen.getByLabelText(deFinance.columns.name)).toHaveValue('Bosch')
    expect(screen.getByLabelText(deFinance.vendors.detail.address.street)).toHaveValue('Ring 1')
    await waitFor(() => expect(vatId).toHaveFocus())
    expect(onChange).not.toHaveBeenCalled()
  })
})
