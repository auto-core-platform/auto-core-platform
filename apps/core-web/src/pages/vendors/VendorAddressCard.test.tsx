import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import errorsDe from '../../../../../locales/de/errors.json'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorSaveBar } from './VendorSaveBar'
import { toAddressDraft, toAddressPayload } from './vendor-address'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const labels = deFinance.vendors.detail.address
const vendor = { id: 'vendor-1', name: 'Stahlgruber', email: 'a@b.test', account_number: '1' } as Vendor

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

function renderCard(overrides: Partial<Vendor> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <VendorSaveBar>
        <VendorAddressCard vendor={{ ...vendor, ...overrides }} canEdit />
      </VendorSaveBar>
    </QueryClientProvider>,
  )
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockResolvedValue(json(200, vendor))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('VendorAddressCard (AUT-1829)', () => {
  it('WHEN the address and a spaced UID are saved THEN the PUT carries the trimmed, normalised values', async () => {
    renderCard()
    fill(labels.street, ' Ring 1 ')
    fill(labels.zip, '1010')
    fill(labels.city, 'Wien')
    fill(labels.country, 'at')
    fill(labels.vatId, 'atu 1234 5678')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(labels.saved))
    const [, init] = vi.mocked(fetchWithAuth).mock.calls[0]
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      addressStreet: 'Ring 1',
      addressZip: '1010',
      addressCity: 'Wien',
      addressCountry: 'AT',
      vatId: 'ATU12345678',
    })
  })

  it('WHEN the server rejects the UID THEN the German error code text shows at the UID field', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      json(400, { statusCode: 400, code: 'VENDOR_VAT_ID_INVALID', message: 'vat_id is not valid' }),
    )
    renderCard({ address_country: 'AT' })
    fill(labels.vatId, 'DE123456789')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.VENDOR_VAT_ID_INVALID)
    expect(screen.getByLabelText(labels.vatId)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(labels.vatId)).toHaveAttribute('aria-describedby', alert.id)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('WHEN the server rejects the country THEN the error shows at the country field', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json(400, { statusCode: 400, code: 'VENDOR_COUNTRY_INVALID' }))
    renderCard()
    fill(labels.country, 'XYZ')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(errorsDe.codes.VENDOR_COUNTRY_INVALID)
    expect(screen.getByLabelText(labels.country)).toHaveAttribute('aria-invalid', 'true')
  })

  it('WHEN the save fails for another reason THEN a toast shows and no field is marked', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json(500, {}))
    renderCard()
    fill(labels.city, 'Graz')
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(labels.saveFailed))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('WHEN the vendor has no address yet THEN every field is empty', () => {
    renderCard()
    for (const label of [labels.street, labels.zip, labels.city, labels.country, labels.vatId]) {
      expect(screen.getByLabelText(label)).toHaveValue('')
    }
  })
})

describe('vendor address mapping', () => {
  it('shows stored values and sends a blank field as an empty string to clear it', () => {
    const draft = toAddressDraft({ ...vendor, address_city: 'Graz', vat_id: 'ATU12345678' })
    expect(draft).toMatchObject({ city: 'Graz', vatId: 'ATU12345678', street: '' })
    expect(toAddressPayload({ ...draft, city: '  ' }).addressCity).toBe('')
  })
})
