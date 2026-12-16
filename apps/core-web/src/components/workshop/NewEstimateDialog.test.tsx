import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import enWorkshop from '../../../../../locales/en/workshop.json'
import { toast } from 'sonner'
import { deWorkshop } from '@/test/de-workshop'
import { NewEstimateDialog } from './NewEstimateDialog'

const text = deWorkshop.estimateQuote
const CUSTOMER = '11111111-1111-4111-8111-111111111111'
const VEHICLE = '22222222-2222-4222-8222-222222222222'

const api = vi.hoisted(() => ({
  createQuote: vi.fn(),
  createTask: vi.fn(),
  vehicles: [] as Array<{ id: string; make: string; model: string; year: number; plate: string }>,
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => ({
    data: id ? { id, type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann' } : undefined,
  }),
}))
vi.mock('@/components/customers/use-customer-picker-search', () => ({
  useCustomerPickerSearch: () => ({ input: '', setInput: vi.fn(), customers: [], isLoading: false }),
}))
vi.mock('@/api/vehicle-lookup', () => ({
  useCustomerVehicles: (customerId: string | null) => ({ vehicles: customerId ? api.vehicles : [], isError: false }),
}))
vi.mock('@/components/workshop/NewEstimateAddVehicle', () => ({
  NewEstimateAddVehicle: ({ customerId }: { customerId: string }) => <button type="button">{`add-vehicle:${customerId}`}</button>,
}))
vi.mock('@/api/workshop-estimates', () => ({
  useCreateWorkshopEstimateQuote: () => ({ mutateAsync: api.createQuote, isPending: false }),
}))
vi.mock('@/api/workshop', () => ({
  useCreateWorkshopTask: () => ({ mutateAsync: api.createTask, isPending: false }),
}))

function Probe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</div>
}

function open(prefill: { customerId?: string; vehicleId?: string }) {
  render(
    <MemoryRouter>
      <NewEstimateDialog open onOpenChange={vi.fn()} prefill={prefill} />
      <Probe />
    </MemoryRouter>,
  )
}

describe('NewEstimateDialog (AUT-1918)', () => {
  beforeEach(() => {
    api.vehicles = [{ id: VEHICLE, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB' }]
    api.createQuote
      .mockReset()
      .mockResolvedValue({ orderId: 'o1', orderNumber: 'WO-1', estimateId: 'e1', estimateNumber: 'KV-1', version: 1, reused: false })
    api.createTask.mockReset().mockResolvedValue({ id: 't1' })
  })
  afterEach(cleanup)

  it('takes customer and vehicle from the context, sends no intake values and opens the new task', async () => {
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    expect(await screen.findByText('Max Mustermann')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/o1?focusTask=t1#estimate-version-1'))
    expect(toast.success).toHaveBeenCalledWith('Kostenvoranschlag KV-1 angelegt')
    expect(api.createQuote).toHaveBeenCalledWith({ customerId: CUSTOMER, vehicleId: VEHICLE })
    expect(api.createTask).toHaveBeenCalledWith({ orderId: 'o1', title: text.defaultTaskTitle })
  })

  it('opens an already open order without adding a second task', async () => {
    api.createQuote.mockResolvedValue({ orderId: 'o9', orderNumber: 'WO-9', estimateId: 'e9', estimateNumber: 'KV-9', version: 2, reused: true })
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    fireEvent.click(await screen.findByRole('button', { name: text.submit }))

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/o9#estimate-version-2'))
    expect(api.createTask).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Kostenvoranschlag KV-9 in Auftrag WO-9 angelegt')
  })

  it('shows the server error and stays open', async () => {
    api.createQuote.mockRejectedValue(new Error('boom'))
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    fireEvent.click(await screen.findByRole('button', { name: text.submit }))

    expect((await screen.findByRole('alert')).textContent).toBe(text.failed)
    expect(screen.getByTestId('location').textContent).toBe('/')
    expect(api.createTask).not.toHaveBeenCalled()
  })

  it('says that a workshop order with an estimate draft is created, in at most 60 characters', () => {
    open({})

    expect(screen.getByText(text.createsOrder)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Auftrag mit KVA anlegen' })).toBeTruthy()
    expect(text.createsOrder.length).toBeLessThanOrEqual(60)
    expect(enWorkshop.estimateQuote.createsOrder.length).toBeLessThanOrEqual(60)
    expect(enWorkshop.estimateQuote.submit).toBe('Create order with estimate')
  })

  it('cannot be submitted without a vehicle', async () => {
    api.vehicles = []
    open({ customerId: CUSTOMER })

    expect(await screen.findByText(text.vehicleNone)).toBeTruthy()
    expect((screen.getByRole('button', { name: text.submit }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('button', { name: `add-vehicle:${CUSTOMER}` })).toBeTruthy()
  })

  it('offers no add-vehicle action while the customer has vehicles', async () => {
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    expect(await screen.findByText('Max Mustermann')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^add-vehicle:/ })).toBeNull()
  })

  it('asks for a customer first when opened without context', () => {
    open({})

    expect(screen.getByText(text.vehicleNeedsCustomer)).toBeTruthy()
    expect((screen.getByRole('button', { name: text.submit }) as HTMLButtonElement).disabled).toBe(true)
  })
})
