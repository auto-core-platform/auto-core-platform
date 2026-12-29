import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderPartyChange } from './OrderPartyChange'

const state = vi.hoisted(() => ({
  role: 'SALES' as FixtureRole,
  status: { available: true, block: null as string | null, vehicleBlocked: false },
  holderId: 'c1' as string | null,
  mutate: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(state.role) }))
vi.mock('@/api/workshop-party-change', () => ({ usePartyChangeStatus: () => ({ data: state.status }) }))
vi.mock('@/api/workshop', () => ({ useUpdateWorkshopOrder: () => ({ mutateAsync: state.mutate, isPending: false }) }))
vi.mock('@/api/vehicles', () => ({
  useVehicle: (id: string) => ({ data: id ? { customer_id: state.holderId } : undefined, isLoading: false }),
}))
vi.mock('@/components/workshop/BookingVehiclePicker', () => ({
  BookingVehiclePicker: ({ onPick }: { onPick: (vehicle: { id: string; label: string }) => void }) => (
    <button type="button" onClick={() => onPick({ id: 'v2', label: 'W-NEU · Skoda Fabia' })}>pick vehicle</button>
  ),
}))
vi.mock('@/components/workshop/EstimateCustomerPicker', () => ({
  EstimateCustomerPicker: ({ onChange }: { onChange: (customer: { id: string; name: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'c2', name: 'Erich Bauer' })}>pick customer</button>
  ),
}))

registerGermanUiForTests()

const order = { id: 'o1', order_number: 'A-1', customer_id: 'c1', vehicle: { id: 'v1' } } as unknown as WorkshopOrder

function renderChange(party: 'customer' | 'vehicle' = 'vehicle') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <OrderPartyChange order={order} party={party} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openDialog = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  state.role = 'SALES'
  state.status = { available: true, block: null, vehicleBlocked: false }
  state.holderId = 'c1'
  state.mutate.mockReset().mockResolvedValue({})
})
afterEach(cleanup)

describe('OrderPartyChange', () => {
  it('saves the picked vehicle without a question when the customer is its holder', async () => {
    renderChange()
    openDialog('Fahrzeug ändern')
    expect(screen.getByRole('button', { name: 'Ändern' })).toBeDisabled()
    expect(screen.getByText('Neues Fahrzeug wählen')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'pick vehicle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }))
    await waitFor(() => expect(state.mutate).toHaveBeenCalledWith({ id: 'o1', vehicleId: 'v2' }))
  })

  it('asks before changing to a customer who is not the holder', async () => {
    renderChange('customer')
    openDialog('Kunde ändern')
    fireEvent.click(screen.getByRole('button', { name: 'pick customer' }))
    expect(screen.getByRole('status')).toHaveTextContent('Kunde ist nicht Halter. Trotzdem ändern?')
    expect(state.mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem ändern' }))
    await waitFor(() => expect(state.mutate).toHaveBeenCalledWith({ id: 'o1', customerId: 'c2' }))
  })

  it('warns about an open order of the new vehicle and sends the confirmation', async () => {
    state.mutate.mockRejectedValueOnce(
      { response: { status: 409, data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'o9', orderNumber: 'A-9' } } },
    )
    renderChange()
    openDialog('Fahrzeug ändern')
    fireEvent.click(screen.getByRole('button', { name: 'pick vehicle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Zum Fahrzeug ist Auftrag A-9 offen.')
    expect(screen.getByRole('link', { name: 'Auftrag öffnen' })).toHaveAttribute('href', '/workshop/orders/o9')
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem ändern' }))
    await waitFor(() =>
      expect(state.mutate).toHaveBeenLastCalledWith({ id: 'o1', vehicleId: 'v2', confirmedOpenOrderIds: ['o9'] }),
    )
  })

  it.each([
    ['SIGNED', 'Unterschrieben – nicht mehr änderbar'],
    ['ESTIMATE_SENT', 'KVA gesendet oder freigegeben – nicht änderbar'],
    ['INVOICE', 'Rechnung angelegt – nicht mehr änderbar'],
  ])('locks both pencils and names the reason: %s', (block, reason) => {
    state.status = { available: true, block, vehicleBlocked: false }
    renderChange('customer')
    const button = screen.getByRole('button', { name: 'Kunde ändern' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(reason)
  })

  it('locks only the vehicle once the order holds records of it', () => {
    state.status = { available: true, block: null, vehicleBlocked: true }
    renderChange('vehicle')
    expect(screen.getByRole('button', { name: 'Fahrzeug ändern' })).toHaveAccessibleDescription('Fahrzeugdaten erfasst – Auto bleibt')
    cleanup()
    renderChange('customer')
    expect(screen.getByRole('button', { name: 'Kunde ändern' })).toBeEnabled()
  })

  it('offers nothing on a closed order and to a mechanic', () => {
    state.status = { available: false, block: null, vehicleBlocked: false }
    renderChange()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    cleanup()
    state.status = { available: true, block: null, vehicleBlocked: false }
    state.role = 'TECH'
    renderChange()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
