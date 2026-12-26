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
  holder: '' as string,
  target: {} as { data?: Record<string, string>; isLoading?: boolean },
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
vi.mock('@/api/vehicles', () => ({
  useVehicle: (id: string) => ({ data: id ? { id, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB', customer_id: api.holder || undefined } : undefined }),
}))
vi.mock('@/components/workshop/NewEstimateAddVehicle', () => ({
  NewEstimateAddVehicle: ({ customerId }: { customerId: string }) => <button type="button">{`add-vehicle:${customerId}`}</button>,
}))
vi.mock('@/api/workshop-estimates', () => ({
  useCreateWorkshopEstimateQuote: () => ({ mutateAsync: api.createQuote, isPending: false }),
  useWorkshopEstimateQuoteTarget: () => ({ data: api.target.data, isLoading: api.target.isLoading ?? false }),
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
    api.holder = CUSTOMER
    api.target = { data: { target: 'NEW_ORDER' } }
    api.vehicles = [{ id: VEHICLE, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB' }]
    api.createQuote
      .mockReset()
      .mockResolvedValue({ orderId: 'o1', orderNumber: 'WO-1', estimateId: 'e1', estimateNumber: 'KV-1', version: 1, reused: false, estimateCreated: true })
    api.createTask.mockReset().mockResolvedValue({ id: 't1' })
  })
  afterEach(cleanup)

  it('takes customer and vehicle from the context, sends no intake values and opens the new task', async () => {
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    expect(await screen.findByText('Max Mustermann')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/o1?focusTask=t1#estimate-version-1'))
    expect(toast.success).toHaveBeenCalledWith('Kostenvoranschlag KV-1 angelegt')
    expect(api.createQuote).toHaveBeenCalledWith({ customerId: CUSTOMER, vehicleId: VEHICLE, requested_by_customer: true })
    expect(api.createTask).toHaveBeenCalledWith({ orderId: 'o1', title: text.defaultTaskTitle })
  })

  it('sends "vom Kunden angefragt" as set by default and as unset when the box is cleared (AUT-2539)', async () => {
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    const box = await screen.findByRole('checkbox', { name: text.requestedByCustomer })
    expect(box.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(box)
    fireEvent.click(screen.getByRole('button', { name: text.submit }))

    await waitFor(() =>
      expect(api.createQuote).toHaveBeenCalledWith({ customerId: CUSTOMER, vehicleId: VEHICLE, requested_by_customer: false }),
    )
  })

  it('opens an already open order without adding a second task', async () => {
    api.createQuote.mockResolvedValue({ orderId: 'o9', orderNumber: 'WO-9', estimateId: 'e9', estimateNumber: 'KV-9', version: 2, reused: true, estimateCreated: false })
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    fireEvent.click(await screen.findByRole('button', { name: text.submit }))

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/o9#estimate-version-2'))
    expect(api.createTask).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Kostenvoranschlag KV-9 in Auftrag WO-9 geöffnet')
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

  it('AUT-2531: hints, but does not block, when the customer is not the holder', async () => {
    api.holder = '33333333-3333-4333-8333-333333333333'
    api.vehicles = []
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    expect(await screen.findByTestId('vehicle-holder-hint')).toHaveProperty('textContent', text.notHolder)
    expect((screen.getByRole('button', { name: text.submit }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('AUT-2531: shows no hint when the customer is the holder', async () => {
    open({ customerId: CUSTOMER, vehicleId: VEHICLE })

    expect(await screen.findByText('Max Mustermann')).toBeTruthy()
    expect(screen.queryByTestId('vehicle-holder-hint')).toBeNull()
  })

  describe('target announcement (AUT-2843)', () => {
    const PREFILL = { customerId: CUSTOMER, vehicleId: VEHICLE }
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

    it('names the open order that gets the new estimate, and the result matches', async () => {
      api.target = { data: { target: 'OPEN_ORDER', orderNumber: 'WO-9' } }
      api.createQuote.mockResolvedValue({ orderId: 'o9', orderNumber: 'WO-9', estimateId: 'e9', estimateNumber: 'KV-9', version: 1, reused: true, estimateCreated: true })
      open(PREFILL)

      expect(await screen.findByText('Kommt in den offenen Auftrag WO-9')).toBeTruthy()
      expect(screen.queryByText(text.createsOrder)).toBeNull()
      fireEvent.click(button('KVA anlegen'))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Kostenvoranschlag KV-9 in Auftrag WO-9 angelegt'))
    })

    it('says that an existing estimate is opened and no new one is made', async () => {
      api.target = { data: { target: 'EXISTING_ESTIMATE', orderNumber: 'WO-9', estimateNumber: 'KV-9' } }
      open(PREFILL)

      expect(await screen.findByText('Öffnet KV-9 in Auftrag WO-9, kein neuer KVA')).toBeTruthy()
      expect(button('KVA öffnen').disabled).toBe(false)
    })

    it('keeps the new order hint without an open order', async () => {
      open(PREFILL)

      expect(await screen.findByText(text.createsOrder)).toBeTruthy()
      expect(button(text.submit).disabled).toBe(false)
    })

    it('disables the submit with a reason when the live order cannot be reused', async () => {
      api.target = { data: { target: 'ORDER_CONFLICT', orderNumber: 'WO-9' } }
      open(PREFILL)

      expect((await screen.findByTestId('disabled-reason')).textContent).toBe('Fahrzeug hat schon Auftrag WO-9')
      expect(button(text.submit).disabled).toBe(true)
      expect(screen.queryByText(text.createsOrder)).toBeNull()
    })

    it('announces nothing and waits while the check runs', async () => {
      api.target = { isLoading: true }
      open(PREFILL)

      expect(await screen.findByText('Max Mustermann')).toBeTruthy()
      expect(screen.queryByText(text.createsOrder)).toBeNull()
      expect(button(text.submit).disabled).toBe(true)
    })

    it('announces nothing but stays usable when the check failed', async () => {
      api.target = {}
      open(PREFILL)

      expect(await screen.findByText('Max Mustermann')).toBeTruthy()
      expect(screen.queryByText(text.createsOrder)).toBeNull()
      expect(button(text.submit).disabled).toBe(false)
    })

    it('has the English texts', () => {
      expect(enWorkshop.estimateQuote.intoOrder).toBe('Goes into open order {{order}}')
      expect(enWorkshop.estimateQuote.opensExisting).toContain('{{number}}')
      expect(enWorkshop.estimateQuote.orderConflict).toContain('{{order}}')
    })
  })
})
