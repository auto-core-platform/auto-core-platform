import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { registerGermanUiForTests } from '@/test/german-ui'
import VehiclePurchasePage from './VehiclePurchasePage'

registerGermanUiForTests()

const texts = deVehicleStock.purchaseContract
const mocks = vi.hoisted(() => ({ role: 'ADMIN', fetch: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as 'ADMIN') }))

const purchase = {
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
  plate: null,
  color: null,
  mileage: 1000,
  purchase_price: 8000,
  vehicle_id: null,
  tax_basis: 'DEALER_MARGIN',
}

const versions = [{ version: 1, text_version: 'v1', created_at: new Date().toISOString() }]

type Server = { stored: Record<string, unknown>; kind: string; status: string; vinInStock: boolean; upToDate: boolean; sent: string[]; bodies: Record<string, unknown>[]; knownVehicleId: string | null }
let server: Server

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const contractState = () => ({
  details: {
    payment_way: null,
    loan_open: null,
    loan_bank: null,
    loan_amount: null,
    known_accidents: null,
    known_defects: null,
    key_count: null,
    handed_over_documents: null,
  },
  versions,
  up_to_date: server.upToDate,
  signed_copy: { filename: 'x.pdf', contentType: 'application/pdf', sizeBytes: 1, uploadedAt: versions[0].created_at },
})

function answer(url: string, init?: RequestInit) {
  const method = init?.method ?? 'GET'
  if (method !== 'GET') {
    server.sent.push(`${method} ${url}`)
    server.bodies.push(init?.body ? JSON.parse(String(init.body)) : {})
  }
  const stored = { ...purchase, status: server.status, acquisition_kind: server.kind, ...server.stored }
  if (url.endsWith('/purchase-contract')) return json(contractState())
  if (url.endsWith('/purchase-contract/details')) return json(contractState())
  if (url.endsWith('/receive')) return json({ ...stored, status: 'RECEIVED' })
  if (url === '/api/vehicle-purchases/p1') {
    if (method === 'PATCH') server.upToDate = false
    return json(stored)
  }
  if (url.startsWith('/api/vehicle-purchases/vin-check')) return json({ inStock: server.vinInStock, vehicleId: server.vinInStock ? 'v1' : null, knownVehicleId: server.knownVehicleId })
  if (url === '/api/vehicles/v-known/parties') {
    const customer = { id: 'c1', type: 'COMPANY', company_name: 'Firma GmbH' }
    return json({ data: [{ id: 'party-bill', role: 'BILL_TO', is_active: true, valid_from: null, customer }], suggested_bill_to: null })
  }
  if (url.startsWith('/api/vehicle-purchases/p1/reversal')) return json({ eligible: false, blockedCode: null })
  if (url.startsWith('/api/vendors/')) return json({ id: 'vendor-1', name: 'Vendor', is_active: true })
  return json({ data: [], meta: { total: 0 } })
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/vehicle-stock/purchases/p1']}>
        <Routes>
          <Route path="/vehicle-stock/purchases/:id" element={<VehiclePurchasePage />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const card = () => screen.findByRole('combobox', { name: `${texts.loan} *` })
const palette = () => renderHook(() => useCurrentRecordActions({ entity: 'vehicle_purchase', id: 'p1' })).result.current

beforeEach(() => {
  mocks.role = 'ADMIN'
  server = { stored: {}, kind: 'DIRECT', status: 'DRAFT', vinInStock: false, upToDate: true, sent: [], bodies: [], knownVehicleId: null }
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => answer(url, init))
})
afterEach(() => {
  cleanup()
  mocks.fetch.mockReset()
})

describe('contract card on the purchase page (AUT-4509)', () => {
  it.each([false, true])('receives a known car and keeps its payer only when chosen: %s (AUT-4697)', async (keep) => {
    server.knownVehicleId = 'v-known'
    renderPage()
    const list = await screen.findByTestId('handover-parties')
    expect(list).toHaveTextContent('Firma GmbH')
    if (keep) fireEvent.click(within(list).getByRole('checkbox'))
    fireEvent.change(await card(), { target: { value: 'no' } })
    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.purchase.receive }))

    await waitFor(() => expect(server.sent).toContain('POST /api/vehicle-purchases/p1/receive'))
    const body = server.bodies[server.sent.indexOf('POST /api/vehicle-purchases/p1/receive')]
    expect(body.keep_party_ids).toEqual(keep ? ['party-bill'] : undefined)
  })

  it('books in a trade-in draft whose fields stay read-only (AUT-3586)', async () => {
    server.kind = 'TRADE_IN'
    renderPage()
    const receive = await screen.findByRole('button', { name: deVehicleStock.purchase.receive })
    await waitFor(() => expect(receive).toBeEnabled())
    expect(screen.getByRole('textbox', { name: `${deVehicleStock.purchase.make} *` })).toBeDisabled()

    fireEvent.click(receive)

    await waitFor(() => expect(server.sent).toContain('POST /api/vehicle-purchases/p1/receive'))
    expect(server.sent.filter((call) => call.startsWith('PATCH'))).toEqual([])
  })

  const companyTradeIn = (tax_basis: string | null) => ({
    seller_type: 'CUSTOMER',
    vendor_id: null,
    customer_id: 'c1',
    customer: { id: 'c1', type: 'COMPANY', first_name: '', last_name: '', company_name: 'Firma GmbH' },
    tax_basis,
  })
  const taxBasis = () => screen.findByRole('combobox', { name: `${deVehicleStock.purchase.tax.basis} *` })
  const receiveButton = () => screen.getByRole('button', { name: deVehicleStock.purchase.receive })
  const loaded = () => screen.findByDisplayValue(purchase.vin)

  it('does not book in a business trade-in without a saved tax case (AUT-3586)', async () => {
    server.kind = 'TRADE_IN'
    server.stored = companyTradeIn(null)
    renderPage()
    await loaded()
    const basis = await taxBasis()
    expect(receiveButton()).toBeDisabled()
    expect(receiveButton()).toHaveAccessibleDescription(deVehicleStock.purchase.tax.reasonBasis)

    fireEvent.change(basis, { target: { value: 'DEALER_MARGIN' } })

    expect(receiveButton()).toBeDisabled()
    expect(receiveButton()).toHaveAccessibleDescription(deVehicleStock.purchase.tax.reasonUnsaved)
  })

  it('does not book in a trade-in whose shown tax case is not the saved one (AUT-3586)', async () => {
    server.kind = 'TRADE_IN'
    server.stored = companyTradeIn('DEALER_MARGIN')
    renderPage()
    await loaded()
    const basis = await taxBasis()
    await waitFor(() => expect(receiveButton()).toBeEnabled())

    fireEvent.change(basis, { target: { value: 'VAT_SHOWN' } })

    expect(receiveButton()).toBeDisabled()
    expect(receiveButton()).toHaveAccessibleDescription(deVehicleStock.purchase.tax.reasonUnsaved)
  })

  it('keeps the seller of a trade-in locked (AUT-3586)', async () => {
    server.kind = 'TRADE_IN'
    server.stored = companyTradeIn('DEALER_MARGIN')
    renderPage()
    await loaded()

    await waitFor(() => expect(screen.getByRole('combobox', { name: /Privatverkäufer/ })).toHaveTextContent('Firma GmbH'))
    expect(screen.getByRole('combobox', { name: /Privatverkäufer/ })).toBeDisabled()
  })

  it('AUT-3600: the seller type select is a 44px touch target', async () => {
    renderPage()
    const select = (await screen.findByText(deVehicleStock.purchase.sellerType)).parentElement?.querySelector('select')
    expect(select).toHaveClass('h-11')
  })

  it('stores a declared loan before the car is received, without a printed contract', async () => {
    renderPage()
    fireEvent.change(await card(), { target: { value: 'yes' } })
    fireEvent.change(screen.getByRole('textbox', { name: `${texts.loanBank} *` }), { target: { value: 'Testbank' } })

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.purchase.receive }))

    await waitFor(() => expect(server.sent).toContain('POST /api/vehicle-purchases/p1/receive'))
    const details = server.sent.indexOf('PUT /api/vehicle-purchases/p1/purchase-contract/details')
    expect(details).toBeGreaterThanOrEqual(0)
    expect(details).toBeLessThan(server.sent.indexOf('POST /api/vehicle-purchases/p1/receive'))
    expect(server.bodies[details]).toMatchObject({ loan_open: true, loan_bank: 'Testbank', loan_amount: null })
  })

  it('stores a declared loan and asks before leaving when the purchase cannot be saved', async () => {
    server.vinInStock = true
    renderPage()
    await card()
    const vin = screen.getByRole('textbox', { name: `${deVehicleStock.purchase.vin} *` })
    fireEvent.change(vin, { target: { value: 'WVWZZZ1JZXW000002' } })
    fireEvent.blur(vin)
    await screen.findByRole('link', { name: deVehicleStock.purchase.vinInStockLink })

    fireEvent.change(await card(), { target: { value: 'yes' } })
    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.purchase.backAria }))

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(server.sent).toEqual(['PUT /api/vehicle-purchases/p1/purchase-contract/details'])
  })

  it('says that the purchase changed after an edit on the same page', async () => {
    renderPage()
    await card()
    const outdated = texts.outdated.replace('{{version}}', '1')
    expect(screen.queryByText(outdated)).toBeNull()

    fireEvent.change(screen.getByRole('textbox', { name: `${deVehicleStock.purchase.make} *` }), { target: { value: 'Opel' } })

    expect(await screen.findByText(outdated, undefined, { timeout: 5000 })).toBeInTheDocument()
  })

  it('offers the newest version and the signed copy in Cmd+K', async () => {
    renderPage()
    await card()

    const ids = palette().map((item) => item.id)
    expect(ids).toContain(ENTITY_ACTION_IDS.vehiclePurchaseContractDownload)
    expect(ids).toContain(ENTITY_ACTION_IDS.vehiclePurchaseContractOpenSigned)
  })

  it('offers SALES no contract file of a received car (AUT-3578)', async () => {
    mocks.role = 'SALES'
    server.status = 'RECEIVED'
    renderPage()
    await card()

    for (const name of [texts.create, texts.download, texts.signed.download]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    const ids = palette().map((item) => item.id)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehiclePurchaseContractDownload)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehiclePurchaseContractOpenSigned)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehiclePurchaseContractCreate)
  })
})
