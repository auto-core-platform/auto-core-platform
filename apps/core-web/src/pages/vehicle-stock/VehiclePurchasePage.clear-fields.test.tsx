import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

import { accessForRole } from '@/access/test-access'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { registerGermanUiForTests } from '@/test/german-ui'
import VehiclePurchasePage from './VehiclePurchasePage'

registerGermanUiForTests()

const copy = deVehicleStock.purchase
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
// The NoVA field only shows for Austrian companies; here every optional field is on screen.
vi.mock('@/components/CapabilityGate', () => ({ CapabilityGate: ({ children }: { children: ReactNode }) => children }))

const filled = {
  id: 'p1',
  purchase_number: 'VP-1',
  status: 'DRAFT',
  acquisition_kind: 'DIRECT',
  seller_type: 'VENDOR',
  vendor_id: 'vendor-1',
  customer_id: null,
  vin: 'WVWZZZ1JZXW000001',
  make: 'Fiat',
  model: '500',
  year: 2020,
  plate: 'W-1AB',
  color: 'Rot',
  mileage: 1000,
  first_registration_date: '2019-03-15',
  fuel_type: 'DIESEL',
  power_kw: 110,
  registration_certificate_no: 'ZB-1',
  key_number: 'KEY-7',
  contained_nova_amount: 500,
  tax_basis: 'DEALER_MARGIN',
  seller_invoice_number: 'RE-9',
  inventory_role: 'USED',
  purchase_price: 8000,
  vehicle_id: null,
}

let stored: Record<string, unknown>
let patches: Record<string, unknown>[]

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function answer(url: string, init?: RequestInit) {
  if (url === '/api/vehicle-purchases/p1') {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      patches.push(body)
      stored = { ...stored, ...body }
    }
    return json(stored)
  }
  if (url.endsWith('/purchase-contract')) return json({ details: {}, versions: [], up_to_date: true, signed_copy: null })
  if (url.startsWith('/api/vehicle-purchases/vin-check')) return json({ inStock: false, vehicleId: null, knownVehicleId: null })
  if (url.startsWith('/api/vehicle-purchases/p1/reversal')) return json({ eligible: false, blockedCode: null })
  if (url.startsWith('/api/vendors/')) return json({ id: 'vendor-1', name: 'Vendor', is_active: true })
  return json({ data: [], meta: { total: 0 } })
}

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/vehicle-stock/purchases/p1']}>
        <Routes>
          <Route path="/vehicle-stock/purchases/:id" element={<VehiclePurchasePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// The label text without its required marker, so "Modell" does not also find "Modelljahr".
const field = (label: string) =>
  screen.getByLabelText<HTMLInputElement>((text) => text.replace(/\s*\*$/, '') === label)
const storedPurchaseShown = () => waitFor(() => expect(field(copy.make).value).toBe('Fiat'))

beforeEach(() => {
  stored = { ...filled }
  patches = []
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => answer(url, init))
})
afterEach(() => {
  cleanup()
  mocks.fetch.mockReset()
})

describe('emptied optional fields of a purchase draft (AUT-3593)', () => {
  it.each([
    ['text', 'plate', copy.plate],
    ['text', 'color', copy.color],
    ['number', 'mileage', copy.mileage],
    ['date', 'first_registration_date', copy.registration.firstRegistration],
    ['select', 'fuel_type', copy.registration.fuel],
    ['number', 'power_kw', copy.registration.powerKw],
    ['text', 'registration_certificate_no', copy.registration.certificateNo],
    ['text', 'key_number', copy.registration.keyNumber],
    ['amount', 'contained_nova_amount', copy.containedNova],
    ['select', 'tax_basis', copy.tax.basis],
    ['text', 'seller_invoice_number', copy.tax.invoiceNumber],
  ])('WHEN the %s field %s is emptied THEN null is saved and it stays empty after reopening', async (_kind, key, label) => {
    const first = openPage()
    await storedPurchaseShown()
    expect(field(label).value).not.toBe('')

    fireEvent.change(field(label), { target: { value: '' } })

    await waitFor(() => expect(patches.at(-1)).toHaveProperty(key, null), { timeout: 3000 })
    first.unmount()
    openPage()
    await storedPurchaseShown()
    expect(field(label).value).toBe('')
  })

  it.each([
    ['VIN', copy.vin],
    ['make', copy.make],
    ['model', copy.model],
    ['year', copy.year],
    ['price', copy.purchasePrice],
  ])('WHEN the required field %s is emptied THEN nothing is saved', async (_name, label) => {
    openPage()
    await storedPurchaseShown()

    fireEvent.change(field(label), { target: { value: '' } })

    // Longer than the autosave delay of 750 ms.
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(patches).toEqual([])
  })
})
