import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { CopyEstimateDialog } from './CopyEstimateDialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/components/workshop/use-new-estimate-form', () => ({
  useNewEstimateForm: () => ({
    customerId: 'cust-1',
    customerName: 'Muster GmbH',
    vehicles: [],
    vehicleId: 'veh-2',
    pickCustomer: vi.fn(),
    pickVehicle: vi.fn(),
  }),
}))
vi.mock('@/components/workshop/EstimateCustomerPicker', () => ({ EstimateCustomerPicker: () => null }))
vi.mock('@/components/workshop/NewEstimateVehicleSelect', () => ({ NewEstimateVehicleSelect: () => null }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function mockApi(target: unknown, post: () => Response = () => json({}, 500)) {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
    init?.method === 'POST' ? post() : json(target),
  )
}

const copied = (priceChanges: unknown[]) =>
  json({ orderId: 'order-9', estimateNumber: 'KV-9', version: 1, priceChanges }, 201)

function Location() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.hash}`}</div>
}

const onClose = vi.fn()

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Location />
        <Routes>
          <Route
            path="*"
            element={<CopyEstimateDialog target={{ version_id: 'ver-1', estimate_number: 'KV-1' }} onClose={onClose} />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const submit = () => screen.getByRole('button', { name: 'Kopieren' })

describe('CopyEstimateDialog (AUT-3893)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('copies and opens the new order when no price changed', async () => {
    mockApi({ target: 'NEW_ORDER' }, () => copied([]))
    renderDialog()

    fireEvent.click(submit())

    await vi.waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/order-9#estimate-version-1'),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('lists changed prices before it opens the new order', async () => {
    mockApi({ target: 'NEW_ORDER' }, () =>
      copied([{ description: 'Ölwechsel', previousUnitPrice: '80.00', unitPrice: '95.00' }]),
    )
    renderDialog()

    fireEvent.click(submit())

    const changes = await screen.findByTestId('estimate-copy-price-changes')
    expect(changes).toHaveTextContent('1 Preis hat sich geändert')
    expect(changes).toHaveTextContent(/Ölwechsel.*80,00.*95,00/)
    fireEvent.click(screen.getByRole('button', { name: 'KV-9 öffnen' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/order-9')
  })

  it('says why a vehicle with an estimate cannot take the copy', async () => {
    mockApi({ target: 'EXISTING_ESTIMATE', orderNumber: 'WO-3', estimateNumber: 'KV-3' })
    renderDialog()

    expect(await screen.findByText('Auftrag hat schon KV-3')).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it('shows the API error when the copy is refused', async () => {
    mockApi({ target: 'NEW_ORDER' }, () => json({ code: 'ESTIMATE_COPY_NO_LINES', message: 'x' }, 409))
    renderDialog()

    fireEvent.click(submit())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Dieser Kostenvoranschlag hat keine Positionen zum Kopieren.',
    )
  })
})
